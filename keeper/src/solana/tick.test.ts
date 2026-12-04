import { Connection, Keypair, PublicKey } from '@solana/web3.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PROGRAM_ID, RaffleStatus } from './constants'
import { pendingPda, rafflePda } from './pdas'
import {
  collectReadyRaffleIds,
  isSolanaEntropyExpired,
  loadKeypair,
  resolveKeypairEnv,
  runSolanaTick,
  SLOT_HASHES_RETENTION,
} from './tick'

function raffleData(id: bigint, status: number, soldOut: bigint): Buffer {
  const data = Buffer.alloc(174)
  data.writeBigUInt64LE(id, 8)
  data.writeUInt32LE(11, 128)
  data.writeUInt32LE(11, 132)
  data.writeUInt32LE(5, 144)
  data.writeBigUInt64LE(soldOut, 148)
  data.writeUInt8(status, 168)
  return data
}

function pendingData(ids: bigint[]): Buffer {
  const data = Buffer.alloc(13 + ids.length * 8)
  data.writeUInt8(1, 8)
  data.writeUInt32LE(ids.length, 9)
  ids.forEach((id, i) => data.writeBigUInt64LE(id, 13 + i * 8))
  return data
}

function fakeConnection(slot: number, accounts: Map<string, Buffer>): Connection {
  return {
    getSlot: async () => slot,
    getAccountInfo: async (pk: PublicKey) => {
      const data = accounts.get(pk.toBase58())
      if (!data) return null
      return { data }
    },
  } as unknown as Connection
}

describe('solana tick helpers', () => {
  it('loads keypair from JSON byte array and rejects non-array', () => {
    const kp = Keypair.generate()
    const raw = JSON.stringify(Array.from(kp.secretKey))
    const loaded = loadKeypair(raw)
    expect(loaded.publicKey.equals(kp.publicKey)).toBe(true)
    expect(() => loadKeypair('not-json-array')).toThrow(/JSON byte array/)
  })

  it('resolveKeypairEnv reads filesystem path', () => {
    const kp = Keypair.generate()
    const dir = mkdtempSync(join(tmpdir(), 'scoop-keeper-'))
    const path = join(dir, 'id.json')
    const raw = JSON.stringify(Array.from(kp.secretKey))
    writeFileSync(path, raw)
    expect(resolveKeypairEnv(raw)).toBe(raw)
    expect(resolveKeypairEnv(path)).toBe(raw)
  })

  it('isSolanaEntropyExpired matches ~512 SlotHashes window', () => {
    const eligible = 1000n
    expect(isSolanaEntropyExpired(eligible, eligible)).toBe(false)
    expect(isSolanaEntropyExpired(eligible + 1n, eligible)).toBe(false)
    expect(isSolanaEntropyExpired(eligible + SLOT_HASHES_RETENTION, eligible)).toBe(false)
    expect(isSolanaEntropyExpired(eligible + SLOT_HASHES_RETENTION + 1n, eligible)).toBe(true)
  })

  it('skips entropy-expired pending ids and ignores ones no longer sold out', async () => {
    const programId = new PublicKey(DEFAULT_PROGRAM_ID)
    const slot = 1_000_000n
    const waitingSoldOut = slot - 5n
    const readySoldOut = slot - 20n
    const expiredSoldOut = slot - SLOT_HASHES_RETENTION - 10n
    const accounts = new Map<string, Buffer>()
    const [pending] = pendingPda(programId)
    accounts.set(pending.toBase58(), pendingData([18n, 19n, 21n, 14n]))
    const put = (id: bigint, status: number, soldOut: bigint) => {
      const [pda] = rafflePda(programId, id)
      accounts.set(pda.toBase58(), raffleData(id, status, soldOut))
    }
    put(18n, RaffleStatus.SoldOut, expiredSoldOut)
    put(19n, RaffleStatus.SoldOut, waitingSoldOut)
    put(21n, RaffleStatus.SoldOut, readySoldOut)
    put(14n, RaffleStatus.Expired, expiredSoldOut)
    const { ready, expired } = await collectReadyRaffleIds(fakeConnection(Number(slot), accounts), programId)
    expect(ready).toEqual([21n])
    expect(expired).toEqual([18n])
  })

  it('runSolanaTick short-circuits without keypair / invalid key', async () => {
    const missing = await runSolanaTick({
      SOLANA_RPC_URL: 'http://127.0.0.1:8899',
      SOLANA_PROGRAM_ID: 'FC9im2jkXhYciLgvEMTgrmvmKMPFkehyM1g3EEnUrpHT',
      SOLANA_KEEPER_KEYPAIR: '',
    })
    expect(missing).toEqual({
      triggered: false,
      reason: 'keypair-missing',
      readyIds: [],
    })

    const bad = await runSolanaTick({
      SOLANA_RPC_URL: 'http://127.0.0.1:8899',
      SOLANA_PROGRAM_ID: 'FC9im2jkXhYciLgvEMTgrmvmKMPFkehyM1g3EEnUrpHT',
      SOLANA_KEEPER_KEYPAIR: 'nope',
    })
    expect(bad.reason).toBe('keypair-invalid')
    expect(bad.triggered).toBe(false)
  })
})
