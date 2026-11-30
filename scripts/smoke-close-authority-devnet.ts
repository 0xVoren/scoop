/**
 * Devnet smoke: after Drawn, buyer/stranger close_buyer_record must fail;
 * Config.authority close succeeds.
 */
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js'
import fs from 'node:fs'
import {
  DEFAULT_PROGRAM_ID,
  LAUNCH,
  NATIVE_MINT,
  RaffleStatus,
  buyerRecordPda,
  buildBuySharesIx,
  buildCloseBuyerRecordIx,
  buildCloseShareBoardIx,
  buildCreateRaffleIx,
  buildDrawIx,
  configPda,
  decodeConfig,
  decodeRaffle,
  rafflePda,
  shareBoardPda,
} from '../keeper/src/solana/index'

const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com'
const PROGRAM_ID = new PublicKey(process.env.SOLANA_PROGRAM_ID ?? DEFAULT_PROGRAM_ID)
const AUTH_PATH =
  process.env.SOLANA_AUTHORITY_KEYPAIR ?? `${process.env.HOME}/.config/solana/id.json`

function loadKp(p: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, 'utf8'))))
}

async function send(connection: Connection, payer: Keypair, ix: Parameters<Transaction['add']>[0]) {
  const tx = new Transaction().add(ix)
  return sendAndConfirmTransaction(connection, tx, [payer], { commitment: 'confirmed' })
}

async function expectFail(label: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    throw new Error(`${label}: expected failure but succeeded`)
  } catch (e) {
    const msg = String(e)
    if (/expected failure/.test(msg)) throw e
    console.log(`OK denied: ${label}`)
  }
}

async function main() {
  const connection = new Connection(RPC, 'confirmed')
  const authority = loadKp(AUTH_PATH)
  const buyer = Keypair.generate()
  const stranger = Keypair.generate()
  console.log(`rpc=${RPC} program=${PROGRAM_ID.toBase58()}`)
  console.log(`authority=${authority.publicKey.toBase58()}`)

  // Fund ephemeral buyer/stranger from authority
  for (const kp of [buyer, stranger]) {
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: authority.publicKey,
        toPubkey: kp.publicKey,
        lamports: Math.floor(0.15 * LAMPORTS_PER_SOL),
      }),
    )
    await sendAndConfirmTransaction(connection, tx, [authority], { commitment: 'confirmed' })
  }

  const [configPk] = configPda(PROGRAM_ID)
  const config = decodeConfig(Buffer.from((await connection.getAccountInfo(configPk))!.data))
  const raffleId = config.nextRaffleId
  const prizeAmount = 50_000_000n // 0.05 SOL
  const pricePerShare = prizeAmount / BigInt(LAUNCH.priceDivisor)
  const totalShares = 2 // min shares for faster buyout

  // Temporarily unlock custom shares if needed — launch default is 11.
  // Use launch defaults (11 shares) to avoid set_protocol_config.
  const shares = LAUNCH.shares
  console.log(`create raffle_id=${raffleId} shares=${shares}`)

  await send(
    connection,
    authority,
    buildCreateRaffleIx({
      programId: PROGRAM_ID,
      creator: authority.publicKey,
      nextRaffleId: raffleId,
      prizeAmount,
      pricePerShare,
      totalShares: shares,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
      drawDelaySlots: LAUNCH.drawDelaySlots,
    }),
  )

  const [buyerRec] = buyerRecordPda(PROGRAM_ID, raffleId, buyer.publicKey)
  // Buy all shares in chunks if needed (max remaining)
  let bought = 0
  while (bought < shares) {
    const n = Math.min(5, shares - bought)
    await send(
      connection,
      buyer,
      buildBuySharesIx({
        programId: PROGRAM_ID,
        buyer: buyer.publicKey,
        raffleId,
        buyerRecord: buyerRec,
        count: n,
      }),
    )
    bought += n
  }

  const [rafflePk] = rafflePda(PROGRAM_ID, raffleId)
  let raffle = decodeRaffle(Buffer.from((await connection.getAccountInfo(rafflePk))!.data))
  if (raffle.status !== RaffleStatus.SoldOut) throw new Error(`expected SoldOut got ${raffle.status}`)
  const eligible = Number(raffle.soldOutSlot) + raffle.drawDelaySlots
  for (;;) {
    const slot = await connection.getSlot('confirmed')
    if (slot > eligible) break
    await new Promise((r) => setTimeout(r, 400))
  }
  await send(
    connection,
    authority,
    buildDrawIx({ programId: PROGRAM_ID, caller: authority.publicKey, raffleId }),
  )
  raffle = decodeRaffle(Buffer.from((await connection.getAccountInfo(rafflePk))!.data))
  if (raffle.status !== RaffleStatus.Drawn) throw new Error(`expected Drawn got ${raffle.status}`)
  console.log(`Drawn raffle_id=${raffleId}`)

  await expectFail('buyer close_buyer_record', () =>
    send(
      connection,
      buyer,
      buildCloseBuyerRecordIx({
        programId: PROGRAM_ID,
        authority: buyer.publicKey,
        recipient: buyer.publicKey,
        raffleId,
        buyer: buyer.publicKey,
        buyerRecord: buyerRec,
      }),
    ),
  )

  await expectFail('stranger close_buyer_record', () =>
    send(
      connection,
      stranger,
      buildCloseBuyerRecordIx({
        programId: PROGRAM_ID,
        authority: stranger.publicKey,
        recipient: stranger.publicKey,
        raffleId,
        buyer: buyer.publicKey,
        buyerRecord: buyerRec,
      }),
    ),
  )

  await expectFail('stranger close_share_board', () =>
    send(
      connection,
      stranger,
      buildCloseShareBoardIx({
        programId: PROGRAM_ID,
        authority: stranger.publicKey,
        recipient: stranger.publicKey,
        raffleId,
      }),
    ),
  )

  await send(
    connection,
    authority,
    buildCloseBuyerRecordIx({
      programId: PROGRAM_ID,
      authority: authority.publicKey,
      recipient: config.feeRecipient,
      raffleId,
      buyer: buyer.publicKey,
      buyerRecord: buyerRec,
    }),
  )
  if (await connection.getAccountInfo(buyerRec)) throw new Error('buyer_record still open')
  console.log('OK authority close_buyer_record')

  const [boardPk] = shareBoardPda(PROGRAM_ID, raffleId)
  await send(
    connection,
    authority,
    buildCloseShareBoardIx({
      programId: PROGRAM_ID,
      authority: authority.publicKey,
      recipient: config.feeRecipient,
      raffleId,
    }),
  )
  if (await connection.getAccountInfo(boardPk)) throw new Error('share_board still open')
  console.log('OK authority close_share_board')
  console.log('SMOKE_CLOSE_AUTHORITY_OK')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
