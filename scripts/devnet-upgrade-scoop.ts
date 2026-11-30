/**
 * Slow-path upgrade: write buffer with backoff (survives public RPC 429), then upgrade.
 *
 *   SOLANA_AUTHORITY_KEYPAIR=~/.config/solana/id.json \
 *   pnpm exec tsx scripts/devnet-upgrade-scoop.ts
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  Connection,
  Keypair,
  PublicKey,
  sendAndConfirmTransaction,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_CLOCK_PUBKEY,
  ComputeBudgetProgram,
} from '@solana/web3.js'

const BPF_UPGRADEABLE = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
/** UpgradeableLoaderState::Buffer metadata (bincode) */
const BUFFER_META = 37
const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com'
const PROGRAM_ID = new PublicKey(
  process.env.SOLANA_PROGRAM_ID ?? 'FC9im2jkXhYciLgvEMTgrmvmKMPFkehyM1g3EEnUrpHT',
)
const SO_PATH =
  process.env.SCOOP_SO ??
  path.join(process.cwd(), 'programs/target/deploy/scoop.so')
const CHUNK = Number(process.env.CHUNK_BYTES ?? 800)
const DELAY_MS = Number(process.env.WRITE_DELAY_MS ?? 500)
const AUTH_PATH =
  process.env.SOLANA_AUTHORITY_KEYPAIR ??
  `${process.env.HOME}/.config/solana/id.json`

function loadKp(p: string): Keypair {
  const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as number[]
  return Keypair.fromSecretKey(Uint8Array.from(raw))
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

/** bincode: u32 disc 0 */
function ixInitializeBuffer(buffer: PublicKey, authority: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: BPF_UPGRADEABLE,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([0, 0, 0, 0]),
  })
}

/** bincode: u32 disc 1 + offset u32 + len u64 + bytes */
function ixWrite(
  buffer: PublicKey,
  authority: PublicKey,
  offset: number,
  bytes: Buffer,
): TransactionInstruction {
  const data = Buffer.alloc(4 + 4 + 8 + bytes.length)
  data.writeUInt32LE(1, 0)
  data.writeUInt32LE(offset, 4)
  data.writeBigUInt64LE(BigInt(bytes.length), 8)
  bytes.copy(data, 16)
  return new TransactionInstruction({
    programId: BPF_UPGRADEABLE,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data,
  })
}

/** bincode: u32 disc 3 — accounts: programdata, program, buffer, spill, rent, clock, authority */
function ixUpgrade(
  programData: PublicKey,
  program: PublicKey,
  buffer: PublicKey,
  spill: PublicKey,
  authority: PublicKey,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: BPF_UPGRADEABLE,
    keys: [
      { pubkey: programData, isSigner: false, isWritable: true },
      { pubkey: program, isSigner: false, isWritable: true },
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: spill, isSigner: false, isWritable: true },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_CLOCK_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([3, 0, 0, 0]),
  })
}

async function sendWithRetry(
  connection: Connection,
  signers: Keypair[],
  ixs: TransactionInstruction[],
  label: string,
): Promise<string> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= 16; attempt++) {
    try {
      const tx = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }),
        ...ixs,
      )
      return await sendAndConfirmTransaction(connection, tx, signers, {
        commitment: 'confirmed',
        maxRetries: 2,
      })
    } catch (e) {
      lastErr = e
      const msg = String(e)
      const backoff = Math.min(45_000, DELAY_MS * 2 ** Math.min(attempt, 7))
      if (/429|Too Many|blockhash|timed out|fetch failed|ECONNRESET|Socket|503|502/i.test(msg)) {
        console.warn(`${label} attempt ${attempt} backoff ${backoff}ms`)
        await sleep(backoff)
        continue
      }
      throw e
    }
  }
  throw lastErr
}

async function main() {
  const authority = loadKp(AUTH_PATH)
  const programBytes = fs.readFileSync(SO_PATH)
  const connection = new Connection(RPC, { commitment: 'confirmed', disableRetryOnRateLimit: false })
  console.log(`rpc=${RPC}`)
  console.log(`authority=${authority.publicKey.toBase58()}`)
  console.log(`program=${PROGRAM_ID.toBase58()}`)
  console.log(`so=${SO_PATH} bytes=${programBytes.length}`)
  console.log(`balance_lamports=${await connection.getBalance(authority.publicKey)}`)

  const info = await connection.getAccountInfo(PROGRAM_ID)
  if (!info) throw new Error('program missing on cluster')
  const programData = new PublicKey(info.data.subarray(4, 36))
  console.log(`programData=${programData.toBase58()}`)

  const bufferSpace = BUFFER_META + programBytes.length
  const bufferRent = await connection.getMinimumBalanceForRentExemption(bufferSpace)
  const buffer = Keypair.generate()
  console.log(`buffer=${buffer.publicKey.toBase58()} space=${bufferSpace} rent=${bufferRent}`)

  const createIx = SystemProgram.createAccount({
    fromPubkey: authority.publicKey,
    newAccountPubkey: buffer.publicKey,
    lamports: bufferRent,
    space: bufferSpace,
    programId: BPF_UPGRADEABLE,
  })
  const initSig = await sendWithRetry(
    connection,
    [authority, buffer],
    [createIx, ixInitializeBuffer(buffer.publicKey, authority.publicKey)],
    'init-buffer',
  )
  console.log(`initialized buffer sig=${initSig}`)

  const total = programBytes.length
  let offset = 0
  let n = 0
  while (offset < total) {
    const end = Math.min(offset + CHUNK, total)
    const chunk = programBytes.subarray(offset, end)
    const sig = await sendWithRetry(
      connection,
      [authority],
      [ixWrite(buffer.publicKey, authority.publicKey, offset, Buffer.from(chunk))],
      `write ${offset}-${end}`,
    )
    n++
    if (n % 20 === 0 || end === total) {
      console.log(`wrote ${end}/${total} txs=${n} last=${sig.slice(0, 12)}…`)
    }
    offset = end
    await sleep(DELAY_MS)
  }

  // Verify ELF magic at buffer offset 37
  const bufInfo = await connection.getAccountInfo(buffer.publicKey, 'confirmed')
  if (!bufInfo) throw new Error('buffer missing after write')
  const elf = bufInfo.data.subarray(BUFFER_META, BUFFER_META + 4)
  if (!(elf[0] === 0x7f && elf[1] === 0x45 && elf[2] === 0x4c && elf[3] === 0x46)) {
    throw new Error(`bad ELF magic in buffer: ${Buffer.from(elf).toString('hex')}`)
  }
  console.log('buffer ELF magic OK')

  const upgradeSig = await sendWithRetry(
    connection,
    [authority],
    [
      ixUpgrade(
        programData,
        PROGRAM_ID,
        buffer.publicKey,
        authority.publicKey,
        authority.publicKey,
      ),
    ],
    'upgrade',
  )
  console.log(`UPGRADE_OK sig=${upgradeSig}`)
  const bal = await connection.getBalance(authority.publicKey)
  console.log(`balance_after_lamports=${bal}`)
  console.log(`balance_after_sol=${(bal / 1e9).toFixed(9)}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
