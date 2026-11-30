'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReadContracts } from 'wagmi'
import { scoopAbi } from '@/abi/scoop'
import { useChainFamily } from '@/chain/selection'
import type { RaffleView } from '@/components/raffle-actions'
import { useSolanaRaffleList } from '@/hooks/useSolanaRaffle'
import { appChain } from '@/lib/chains'
import { scoopAddress, sortByMarketplace } from '@/lib/scoop'
import { useNextOrderId } from './useRaffle'

/** How many older orderIds to pull per load-more step. */
const PAGE = 24
/** Keep auto-filling until we have this many live cards (or hit genesis). */
const TARGET_LIVE = 12
const MAX_AUTO_PAGES = 8
const ZERO = '0x0000000000000000000000000000000000000000'

export type ListedRaffle = RaffleView & { orderId: bigint }

function useEvmRaffleList() {
  const { data: nextId, isLoading: loadingNext } = useNextOrderId()
  const [pages, setPages] = useState(1)
  const [autoPages, setAutoPages] = useState(0)
  const prevLiveRef = useRef<ListedRaffle[]>([])

  const last = nextId && nextId > BigInt(1) ? Number(nextId) - 1 : 0
  const windowSize = PAGE * pages
  const start = last > 0 ? Math.max(1, last - windowSize + 1) : 0

  const ids = useMemo(() => {
    if (last <= 0) return [] as bigint[]
    const out: bigint[] = []
    for (let i = last; i >= start; i--) out.push(BigInt(i))
    return out
  }, [last, start])

  const canLoadMore = start > 1

  const contracts = useMemo(
    () =>
      ids.map((orderId) => ({
        address: scoopAddress,
        abi: scoopAbi,
        functionName: 'getRaffle' as const,
        args: [orderId] as const,
        chainId: appChain.id,
      })),
    [ids],
  )

  const { data, isLoading, isFetching, isPending, refetch } = useReadContracts({
    contracts,
    query: {
      enabled: ids.length > 0,
      // Keep prior multicall rows while the id window grows / refetches.
      placeholderData: keepPreviousData,
      staleTime: 12_000,
      refetchOnWindowFocus: false,
    },
  })

  const raffles = useMemo(() => {
    if (!data) return prevLiveRef.current
    const list = data
      .map((row, i) => {
        if (row.status !== 'success' || !row.result) return null
        // placeholderData may be shorter than the expanded `ids` window.
        const orderId = ids[i]
        if (orderId === undefined) return null
        const r = row.result as RaffleView
        if (!r.creator || r.creator === ZERO) return null
        return { orderId, ...r }
      })
      .filter(Boolean) as ListedRaffle[]

    const live = sortByMarketplace(list, { activeOnly: true })
    // Never flash empty while a background refetch / page expand is in flight.
    if (live.length === 0 && prevLiveRef.current.length > 0 && (isFetching || isPending)) {
      return prevLiveRef.current
    }
    prevLiveRef.current = live
    return live
  }, [data, ids, isFetching, isPending])

  const hasAnyOnChain = last > 0
  const scannedAll = !canLoadMore

  useEffect(() => {
    if (loadingNext || isLoading || isFetching) return
    if (!canLoadMore) return
    if (raffles.length >= TARGET_LIVE) return
    if (autoPages >= MAX_AUTO_PAGES) return
    setAutoPages((n) => n + 1)
    setPages((p) => p + 1)
  }, [loadingNext, isLoading, isFetching, canLoadMore, raffles.length, autoPages])

  const loadMore = useCallback(() => {
    if (!canLoadMore) return
    setPages((p) => p + 1)
  }, [canLoadMore])

  return {
    raffles,
    // Skeleton only on the first cold load — never on background refetch.
    isLoading: (loadingNext || (ids.length > 0 && isLoading)) && raffles.length === 0,
    isFetching,
    refetch,
    nextId,
    hasAnyOnChain,
    canLoadMore,
    scannedAll,
    loadMore,
    incomplete: false as const,
  }
}

/** Browse list: active marketplace only; Solana uses Raffle GPA (+ settled archive). */
export function useRaffleList() {
  const { family, ready } = useChainFamily()
  const evm = useEvmRaffleList()
  const sol = useSolanaRaffleList()

  // Avoid one-frame EVM→Solana swap after localStorage hydrate.
  if (!ready) {
    return {
      raffles: [] as ListedRaffle[],
      settled: [] as ListedRaffle[],
      isLoading: true,
      isFetching: false,
      refetch: () => {},
      nextId: undefined as bigint | undefined,
      hasAnyOnChain: false,
      canLoadMore: false,
      scannedAll: false,
      loadMore: () => {},
      incomplete: false as const,
      gpaFailed: false,
    }
  }

  if (family === 'solana') {
    return {
      raffles: sol.raffles,
      settled: sol.settled,
      isLoading: sol.isLoading,
      isFetching: sol.isFetching,
      refetch: sol.refetch,
      nextId: sol.nextId,
      hasAnyOnChain: sol.hasAnyOnChain,
      canLoadMore: sol.canLoadMore,
      scannedAll: sol.scannedAll,
      loadMore: sol.loadMore,
      incomplete: sol.incomplete,
      gpaFailed: sol.gpaFailed,
    }
  }
  return { ...evm, settled: [] as ListedRaffle[], gpaFailed: false }
}
