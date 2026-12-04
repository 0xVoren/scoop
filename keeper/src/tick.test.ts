import type { PublicClient } from 'viem'
import { describe, expect, it } from 'vitest'
import {
  collectReadyIds,
  EVM_BLOCKHASH_RETENTION,
  isEvmEntropyExpired,
  resolveChain,
  runTick,
} from './tick'

/** Pending rows are [orderId, eligibleBlock], same shape as pendingDrawAt. */
function pendingClient(head: bigint, rows: Array<[bigint, bigint]>): PublicClient {
  return {
    getBlockNumber: async () => head,
    readContract: async (args: { functionName: string; args?: readonly bigint[] }) => {
      if (args.functionName === 'pendingDrawCount') return BigInt(rows.length)
      if (args.functionName === 'pendingDrawAt') {
        const row = rows[Number(args.args?.[0] ?? 0)]
        if (!row) throw new Error('missing pending row')
        return row
      }
      throw new Error(args.functionName)
    },
  } as unknown as PublicClient
}

describe('evm tick helpers', () => {
  it('resolveChain maps env strings', () => {
    expect(resolveChain('mainnet').id).toBe(56)
    expect(resolveChain('testnet').id).toBe(97)
    expect(resolveChain('local').id).toBe(31337)
  })

  it('isEvmEntropyExpired matches ~256 blockhash window', () => {
    const eligible = 1000n
    expect(isEvmEntropyExpired(eligible, eligible)).toBe(false)
    expect(isEvmEntropyExpired(eligible + 1n, eligible)).toBe(false)
    expect(isEvmEntropyExpired(eligible + EVM_BLOCKHASH_RETENTION, eligible)).toBe(false)
    expect(isEvmEntropyExpired(eligible + EVM_BLOCKHASH_RETENTION + 1n, eligible)).toBe(true)
  })

  it('keeps a drawable id and skips one whose blockhash window has closed', async () => {
    const head = 10_000n
    const waitingEligible = head
    const readyEligible = head - 10n
    const expiredEligible = head - EVM_BLOCKHASH_RETENTION - 1n
    const { ready, expired } = await collectReadyIds(
      pendingClient(head, [
        [1n, waitingEligible],
        [19n, readyEligible],
        [21n, expiredEligible],
      ]),
      '0xfB2678ff49967B073F6537781EC3d35DE731a5DF',
    )
    expect(ready).toEqual([19n])
    expect(expired).toEqual([21n])
  })

  it('runTick short-circuits without diamond / invalid key', async () => {
    const noDiamond = await runTick({
      KEEPER_PRIVATE_KEY: `0x${'11'.repeat(32)}`,
      RPC_URL: 'http://127.0.0.1:8545',
      DIAMOND_ADDRESS: '0x0000000000000000000000000000000000000000',
      CHAIN: 'local',
    })
    expect(noDiamond).toEqual({
      triggered: false,
      reason: 'diamond-unconfigured',
      readyIds: [],
    })

    const badKey = await runTick({
      KEEPER_PRIVATE_KEY: 'not-a-key',
      RPC_URL: 'http://127.0.0.1:8545',
      DIAMOND_ADDRESS: '0x1111111111111111111111111111111111111111',
      CHAIN: 'local',
    })
    expect(badKey).toEqual({
      triggered: false,
      reason: 'key-invalid',
      readyIds: [],
    })
  })
})
