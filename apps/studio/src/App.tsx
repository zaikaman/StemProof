import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  AppShell,
  Fingerprint,
  GridTick,
  IconFolder,
  IconKey,
  IconLayers,
  IconShieldCheck,
  SoundField,
  StatusBadge,
  type NavGroup,
} from '@stemproof/ui'
import { homeHref } from '@stemproof/ui/site'
import { type SignedOrder } from '@stemproof/stellar'
import { validateOrder } from '@stemproof/generated/stemproof.js'
import { KeyManager } from './keys/KeyManager'
import type { KeySession } from './keys/session'
import { MusicianReview } from './offers/MusicianReview'
import { PurchasedStudio } from './timeline/Studio'
import { ProjectForm } from './orders/ProjectForm'
import { db, type OrderRecord } from './orders/db'
import { saveOrder } from './orders/journal'
import { OrderHistory } from './orders/OrderHistory'
import { CheckoutReview } from './orders/CheckoutReview'
import { ReceiptPanel } from './receipts/ReceiptPanel'
import { ReceiptClient } from './receipts/client'
import { resumeCollection } from './receipts/collect'
import { TrustSetup } from './trust/TrustSetup'
import type { TrustBundle } from './trust/PolicyEnroll'
import a from '../../../fixtures/receipts/a/order.json'
import b from '../../../fixtures/receipts/b/order.json'
import { formatXlm, totalStroops } from './orders/money'

const collector = new ReceiptClient(import.meta.env.VITE_RECEIPT_ORIGIN || 'http://127.0.0.1:8787')

function Workspace({ trust }: { trust: TrustBundle }) {
  const { policy, bytes, validators } = trust
  const [view, setView] = useState<'history' | 'project' | 'review' | 'mix'>('history')
  const [mixKey, setMixKey] = useState('')
  const [key, setKey] = useState('')
  const [order, setOrder] = useState<OrderRecord>()
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void resumeCollection(bytes, validators, collector, controller.signal).catch(() =>
      setError('Evidence polling stopped. Reopen the workspace to retry.'),
    )
    return () => controller.abort()
  }, [bytes, validators])

  useEffect(() => {
    if (!key) return
    const sub = liveQuery(() => db.orders.get(key)).subscribe({
      next: setOrder,
      error: () => setError('Order unavailable. Check local storage.'),
    })
    return () => sub.unsubscribe()
  }, [key])

  function select(id: string) {
    setKey(id)
    setView('review')
    setError('')
    window.scrollTo(0, 0)
  }

  async function save(value: SignedOrder) {
    const digest = validateOrder(new TextEncoder().encode(JSON.stringify(value)), bytes)
    const saved = await saveOrder(value, digest)
    select(saved.key)
  }

  return (
    <>
      <div className="fc-band fc-band-tight workspace-bar">
        <div className="fc-segmented" role="group" aria-label="Workspace view">
          <button type="button" aria-pressed={view === 'history'} onClick={() => setView('history')}>
            Orders
          </button>
          <button type="button" aria-pressed={view === 'project'} onClick={() => setView('project')}>
            New project
          </button>
          {order && order.key === key && order.profile === policy.epoch && (
            <button type="button" aria-pressed={view === 'review'} onClick={() => setView('review')}>
              Active checkout
            </button>
          )}
          {mixKey && mixKey === key && (
            <button type="button" aria-pressed={view === 'mix'} onClick={() => setView('mix')}>
              Mix
            </button>
          )}
        </div>

        <div className="workspace-policy-meta">
          <StatusBadge tone="info">{policy.epoch}</StatusBadge>
          <span className="sp-mono text-xs text-[var(--alpha-56)]">
            Ledgers {policy.firstLedger}–{policy.lastLedger} · {policy.signers.length} signers
          </span>
        </div>
      </div>

      {error && (
        <div className="fc-band fc-band-tight">
          <p role="alert" className="sp-alert sp-alert-fail">
            {error}
          </p>
        </div>
      )}

      {view === 'history' && <OrderHistory policy={policy} client={collector} onSelect={select} />}

      {view === 'project' && <ProjectForm key={policy.policyId} policy={policy} onOrder={save} />}

      {view === 'mix' && order?.key === key && order.profile === policy.epoch && (
        <PurchasedStudio key={key} order={order} trust={trust} />
      )}
      {view === 'review' && order && order.key === key && order.profile === policy.epoch && (
        <>
          <CheckoutReview key={key} order={order} policy={policy} client={collector} />
          {order.txHash && (
            <ReceiptPanel
              key={key + order.txHash}
              order={order}
              policy={bytes}
              validators={validators}
              client={collector}
              onContinue={() => {
                setMixKey(key)
                setView('mix')
                window.scrollTo(0, 0)
              }}
            />
          )}
        </>
      )}
    </>
  )
}

function Contributor() {
  const [session, setSession] = useState<KeySession | null>(null)
  return (
    <>
      <KeyManager onSession={setSession} />
      {!session && <SoundField scene="keys" />}
      {session?.role === 'musician' && <MusicianReview key={session.publicKey} session={session} />}
      {session?.role === 'editor' && (
        <section className="fc-band fc-band-tight">
          <h3>Editor key active</h3>
          <p className="sp-field-hint mt-1">
            Share the public key above with the producer for policy enrollment.
          </p>
        </section>
      )}
    </>
  )
}

function Examples() {
  return (
    <section aria-label="Historical testnet purchases">
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className="section-top">
          <div>
            <h2>Historical testnet purchases</h2>
            <p className="section-lead">15 December 2026 atomic three-recipient splits.</p>
          </div>
          <StatusBadge tone="neutral">Read-only</StatusBadge>
        </div>
      </div>

      <div className="fc-band">
        <div className="examples-list">
          {[a, b].map(({ purchase, transactionHash }, i) => {
            const total = formatXlm(totalStroops(purchase.items.map((x) => x.price)))
            return (
              <details key={transactionHash} className="sp-card sp-disclosure example-card" open={i === 0}>
                <summary className="example-summary">
                  <div className="example-summary-left">
                    <span className="master-art" aria-hidden="true">
                      {i ? 'B' : 'A'}
                    </span>
                    <div className="example-heading">
                      <strong>Campaign {i ? 'B' : 'A'}</strong>
                      <span className="example-sub">Drums / Bass / Keys</span>
                    </div>
                  </div>
                  <strong className="sp-mono example-total">{total} XLM</strong>
                </summary>

                <div className="example-body mt-4">
                  <div className="overflow-x-auto">
                    <table className="sp-table">
                      <thead>
                        <tr>
                          <th>Part</th>
                          <th>Payee</th>
                          <th className="col-num">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {purchase.items.map((item) => (
                          <tr key={item.slot}>
                            <td>
                              <strong>{['Drums', 'Bass', 'Keys'][item.slot]}</strong>
                            </td>
                            <td>
                              <code className="sp-mono text-xs">{item.payee}</code>
                            </td>
                            <td className="sp-mono col-num">{formatXlm(item.price)} XLM</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <dl className="kv-grid mt-3 pt-3 border-t border-[var(--border-faint)]">
                    <dt>Order</dt>
                    <dd>
                      <Fingerprint label="Order ID" value={purchase.orderId} />
                    </dd>
                    <dt>Transaction</dt>
                    <dd>
                      <Fingerprint label="Transaction hash" value={transactionHash} />
                    </dd>
                  </dl>
                </div>
              </details>
            )
          })}
        </div>
      </div>
    </section>
  )
}

const modes = ['Workspace', 'Contributor desk', 'Testnet examples'] as const
type Mode = (typeof modes)[number]

function modeFromHash(): Mode {
  if (typeof window === 'undefined') return 'Workspace'
  const h = window.location.hash
  if (h === '#contributor') return 'Contributor desk'
  if (h === '#examples') return 'Testnet examples'
  return 'Workspace'
}

export function App({
  homeTarget,
  verifyTarget,
}: {
  homeTarget?: string | undefined
  verifyTarget?: string | undefined
} = {}) {
  const [mode, setMode] = useState<Mode>(modeFromHash)
  const [trust, setTrust] = useState<TrustBundle>()

  const resolvedHome = homeTarget ?? (import.meta.env.STEMPROOF_SITE ? homeHref : undefined)
  const resolvedVerify = verifyTarget ?? homeHref + '#verify'

  useEffect(() => {
    const sync = () => {
      // Keep the current desk visible while the home transition closes over it.
      if (homeTarget && (location.hash === homeTarget || !location.hash)) return
      setMode(modeFromHash())
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [homeTarget])

  function selectMode(next: Mode) {
    setMode(next)
    const hash =
      next === 'Contributor desk' ? '#contributor' : next === 'Testnet examples' ? '#examples' : '#workspace'
    if (window.location.hash !== hash) {
      history.replaceState(null, '', hash)
    }
  }

  const groups: NavGroup[] = []
  if (import.meta.env.STEMPROOF_SITE) {
    groups.push({
      title: 'Verify',
      items: [
        {
          id: 'verify',
          label: 'Verify WAV',
          icon: <IconShieldCheck />,
          active: false,
          href: resolvedVerify,
        },
      ],
    })
  }
  groups.push({
    title: 'Studio',
    items: [
      {
        id: 'workspace',
        label: 'Workspace',
        icon: <IconFolder />,
        active: mode === 'Workspace',
        onClick: () => selectMode('Workspace'),
      },
      {
        id: 'contributor',
        label: 'Contributor',
        icon: <IconKey />,
        active: mode === 'Contributor desk',
        onClick: () => selectMode('Contributor desk'),
      },
      {
        id: 'examples',
        label: 'Examples',
        icon: <IconLayers />,
        active: mode === 'Testnet examples',
        onClick: () => selectMode('Testnet examples'),
      },
    ],
  })

  const sidebarFooter = (
    <div className="fc-side-status">
      <div className="flex items-center justify-between gap-2">
        <span className="mode-pill">{mode === 'Workspace' ? 'Live testnet' : 'Local files'}</span>
      </div>
      {trust ? (
        <>
          <div className="sp-mono text-xs text-[var(--alpha-72)] truncate">{trust.policy.epoch}</div>
          <button
            type="button"
            className="fc-btn fc-btn-dark fc-btn-sm w-full"
            onClick={() => {
              setTrust(undefined)
              selectMode('Workspace')
            }}
          >
            Change trust files
          </button>
        </>
      ) : (
        <span className="sp-field-hint">No policy loaded</span>
      )}
    </div>
  )

  return (
    <AppShell
      className="studio-app"
      homeHref={resolvedHome}
      groups={groups}
      sidebarFooter={sidebarFooter}
      sidebarFooterCollapsed={
        <div
          className="fc-rail-badge"
          title={
            trust
              ? trust.policy.epoch
              : mode === 'Workspace'
                ? 'Live testnet · No policy loaded'
                : 'Local files'
          }
        >
          <span className="fc-rail-dot" />
        </div>
      }
      headerLeft={
        <div className="flex items-center gap-2">
          <h1 className="studio-title">Licensing studio</h1>
          <span className="header-mode-tag">
            {mode === 'Workspace' && trust ? trust.policy.epoch : mode === 'Workspace' ? 'Testnet' : 'Local'}
          </span>
        </div>
      }
    >
      <main className="fc-frame">
        {mode === 'Testnet examples' ? (
          <Examples />
        ) : mode === 'Contributor desk' ? (
          <Contributor />
        ) : trust ? (
          <Workspace trust={trust} />
        ) : (
          <TrustSetup onOpen={setTrust} />
        )}
      </main>
    </AppShell>
  )
}
