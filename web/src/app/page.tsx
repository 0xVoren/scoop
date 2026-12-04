'use client'

import Link from 'next/link'
import { useChainFamily } from '@/chain/selection'
import { RaffleCard } from '@/components/raffle-card'
import { useRaffleList } from '@/hooks/useRaffleList'
import { useT } from '@/lib/i18n'

export default function HomePage() {
  const { family } = useChainFamily()
  const {
    raffles,
    settled,
    isLoading,
    isFetching,
    refetch,
    hasAnyOnChain,
    canLoadMore,
    loadMore,
    incomplete,
  } = useRaffleList()
  const t = useT()

  return (
    <>
      <header className="board-head" id="live">
        <div>
          <h1>{t('homeTitle')}</h1>
          <p>{family === 'solana' ? t('homeRuleSolana') : t('homeRule')}</p>
        </div>
      </header>

      <div className="layout">
        <div>
          {family === 'solana' && incomplete && (
            <p className="flash warn" style={{ marginBottom: 16 }}>
              {t('homeSolanaIndexHint')}
            </p>
          )}

          {isLoading && raffles.length === 0 && (
            <div
              className="skeleton-grid"
              role="status"
              aria-busy="true"
              aria-label={t('homeLoading')}
            >
              <div className="skeleton-card" />
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          )}
          {!isLoading && raffles.length === 0 && (
            <div className="empty">
              {hasAnyOnChain ? (
                <>
                  {t('homeEmptyActive')} <Link href="/me">{t('navMe')}</Link>
                  {family === 'solana' && settled.length > 0 ? (
                    <>
                      {' '}
                      <a href="#archive">{t('homeArchiveLink')}</a>
                    </>
                  ) : null}
                </>
              ) : family === 'solana' ? (
                (() => {
                  const [before = '', after = ''] = t('homeEmptySolana').split(
                    'NEXT_PUBLIC_SOLANA_PROGRAM_ID',
                  )
                  return (
                    <span>
                      {before}
                      <code className="mono">NEXT_PUBLIC_SOLANA_PROGRAM_ID</code>
                      {after}
                    </span>
                  )
                })()
              ) : (
                (() => {
                  const [before = '', after = ''] = t('homeEmpty').split(
                    'NEXT_PUBLIC_SCOOP_DIAMOND',
                  )
                  return (
                    <span>
                      {before}
                      <code className="mono">NEXT_PUBLIC_SCOOP_DIAMOND</code>
                      {after}
                    </span>
                  )
                })()
              )}
            </div>
          )}
          <div className="grid">
            {raffles.map((r) => (
              <RaffleCard key={r.orderId.toString()} {...r} onDone={() => refetch()} />
            ))}
          </div>
          {!isLoading && canLoadMore && (
            <div className="load-more">
              <button
                type="button"
                className="btn touch"
                disabled={isFetching}
                onClick={() => loadMore()}
              >
                {isFetching ? t('homeLoading') : t('homeLoadMore')}
              </button>
            </div>
          )}

          {family === 'solana' && settled.length > 0 && (
            <section className="me-sect archive-sect" id="archive">
              <h2 className="me-sect-h">{t('homeArchiveTitle')}</h2>
              <p className="muted small archive-lead">{t('homeArchiveLead')}</p>
              <div className="grid">
                {settled.map((r) => (
                  <RaffleCard key={`s-${r.orderId.toString()}`} {...r} onDone={() => refetch()} />
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="side" aria-label={t('sideAria')}>
          <div className="sect">
            <h2>{t('stepsTitle')}</h2>
            <ol className="steps">
              <li>{t('stepBuy')}</li>
              <li>{family === 'solana' ? t('stepDrawSolana') : t('stepDraw')}</li>
              <li>{t('stepRefund')}</li>
            </ol>
          </div>
        </aside>
      </div>
    </>
  )
}
