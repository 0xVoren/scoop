import {
  createPublicClient,
  createWalletClient,
  http,
  type Chain,
  type Hex,
  type PublicClient,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc, bscTestnet, hardhat } from 'viem/chains'

/** EVM `blockhash` retention (~256). Past this, draw reverts DrawEntropyExpired. */
export const EVM_BLOCKHASH_RETENTION = 256n

const ABI = [
  {
    type: 'function',
    name: 'pendingDrawCount',
    inputs: [],
    outputs: [{ type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'pendingDrawAt',
    inputs: [{ name: 'index', type: 'uint256' }],
    outputs: [
      { name: 'orderId', type: 'uint256' },
      { name: 'eligibleBlock', type: 'uint64' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'draw',
    inputs: [{ name: 'orderId', type: 'uint256' }],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const

export type KeeperEnv = {
  KEEPER_PRIVATE_KEY: string
  RPC_URL: string
  DIAMOND_ADDRESS: string
  CHAIN: string
}

export type TickResult = {
  triggered: boolean
  reason: string
  readyIds: string[]
  /** Order ids skipped because entropy aged out of the ~256 blockhash window. */
  expiredIds?: string[]
  hashes?: Hex[]
}

export function resolveChain(chainEnv: string): Chain {
  if (chainEnv === 'mainnet') return bsc
  if (chainEnv === 'testnet') return bscTestnet
  return hardhat
}

/** Whether `blockhash(eligible)` is expected to be unavailable (`head > eligible + 256`). */
export function isEvmEntropyExpired(head: bigint, eligible: bigint): boolean {
  return head > eligible && head > eligible + EVM_BLOCKHASH_RETENTION
}

/**
 * Collect pending orderIds whose eligibleBlock has been passed (`block.number > eligible`)
 * and whose entropy has not aged out of the ~256 window.
 */
export async function collectReadyIds(
  publicClient: PublicClient,
  diamond: `0x${string}`,
): Promise<{ ready: bigint[]; expired: bigint[] }> {
  const count = await publicClient.readContract({
    address: diamond,
    abi: ABI,
    functionName: 'pendingDrawCount',
  })
  if (count === BigInt(0)) return { ready: [], expired: [] }

  const head = await publicClient.getBlockNumber()
  const ready: bigint[] = []
  const expired: bigint[] = []
  for (let i = BigInt(0); i < count; i++) {
    const [orderId, eligible] = await publicClient.readContract({
      address: diamond,
      abi: ABI,
      functionName: 'pendingDrawAt',
      args: [i],
    })
    if (head <= eligible) continue
    if (isEvmEntropyExpired(head, eligible)) {
      expired.push(orderId)
      continue
    }
    ready.push(orderId)
  }
  return { ready, expired }
}

/**
 * One keeper tick: scan pendingDraw → per-id `draw` for ready ids.
 * Per-id (not drawMany) so one DrawEntropyExpired / race cannot block the rest.
 * Expired pending are skipped (users refund/recover) — mirrors Solana keeper.
 */
export async function runTick(
  env: KeeperEnv,
  waitUntil: (p: Promise<unknown>) => void = () => {},
): Promise<TickResult> {
  const diamond = env.DIAMOND_ADDRESS as `0x${string}`
  if (!diamond || diamond === '0x0000000000000000000000000000000000000000') {
    return { triggered: false, reason: 'diamond-unconfigured', readyIds: [] }
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(env.KEEPER_PRIVATE_KEY)) {
    return { triggered: false, reason: 'key-invalid', readyIds: [] }
  }

  const chain = resolveChain(env.CHAIN)
  const transport = http(env.RPC_URL)
  const publicClient = createPublicClient({ chain, transport })

  let ready: bigint[]
  let expired: bigint[]
  try {
    ;({ ready, expired } = await collectReadyIds(publicClient, diamond))
  } catch (err) {
    console.error('pendingDraw read failed:', (err as Error).message)
    return { triggered: false, reason: 'rpc-error', readyIds: [] }
  }

  const expiredIds = expired.map((id) => id.toString())
  for (const id of expiredIds) {
    console.warn(
      `order ${id} entropy expired (past ~${EVM_BLOCKHASH_RETENTION} blocks); skip draw — users should refund`,
    )
  }

  const readyIds = ready.map((id) => id.toString())
  if (ready.length === 0) {
    console.log(
      expired.length > 0
        ? `no drawable pendingDraw (${expired.length} expired skipped)`
        : 'no ready pendingDraw',
    )
    return {
      triggered: false,
      reason: expired.length > 0 ? 'only-expired' : 'not-ready',
      readyIds,
      expiredIds,
    }
  }

  console.log(`ready orderIds=[${readyIds.join(',')}], drawing per-id`)

  const account = privateKeyToAccount(env.KEEPER_PRIVATE_KEY as Hex)
  const walletClient = createWalletClient({ account, chain, transport })

  const hashes: Hex[] = []
  const drawnIds: string[] = []
  let anySent = false

  for (const orderId of ready) {
    const idStr = orderId.toString()
    try {
      const { request } = await publicClient.simulateContract({
        account,
        address: diamond,
        abi: ABI,
        functionName: 'draw',
        args: [orderId],
      })
      const hash = await walletClient.writeContract(request)
      console.log(`draw(${idStr}) sent:`, hash)
      hashes.push(hash)
      drawnIds.push(idStr)
      anySent = true
      waitUntil(
        publicClient
          .waitForTransactionReceipt({ hash })
          .then((r) => console.log(`draw(${idStr}) confirmed:`, r.status))
          .catch((err) =>
            console.warn(`wait for draw(${idStr}) receipt failed:`, (err as Error).message),
          ),
      )
    } catch (err) {
      // Isolate failures: expired / raced / not sold-out — continue remaining ids.
      console.warn(`draw(${idStr}) skipped:`, (err as Error).message)
    }
  }

  if (!anySent) {
    return {
      triggered: false,
      reason: 'skipped-or-raced',
      readyIds,
      expiredIds,
      hashes,
    }
  }

  return {
    triggered: true,
    reason: 'sent',
    readyIds: drawnIds,
    expiredIds,
    hashes,
  }
}
