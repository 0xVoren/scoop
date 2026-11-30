import { describe, expect, it } from 'vitest'
import {
  EVM_BLOCKHASH_RETENTION,
  isEvmEntropyExpired,
  resolveChain,
  runTick,
} from './tick'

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
