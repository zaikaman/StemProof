import { lazy, Suspense, useCallback, useEffect, useState, useRef } from 'react'
import { ActionDialog, StudioHeading, PageSkeleton, testnetTxUrl } from '@stemproof/ui'
import type { PayoutWallet } from '@stemproof/stellar'
import { Studio } from './timeline/Studio'
import { originalMix, randomId, replaceTrack, type Arrangement } from './orders/project'
import { formatXlm } from './orders/money'
import type { MonoSource } from './media/import'
import {
  audio,
  history,
  isSelfOwned,
  issue,
  labels,
  list,
  parts,
  pricingSummary,
  seconds,
  selectionWarnings,
  utc,
  type Stem,
} from './catalog/api'
import { blocked } from './catalog/rules'
import type { Journal } from './catalog/payment'
import { useWallet } from './wallet/WalletContext'

const Delivery = lazy(() => import('./catalog/Delivery').then((m) => ({ default: m.Delivery })))

type Props = {
  wallet: PayoutWallet | undefined
  inactive?: boolean
  pendingStem?: Stem | null
  onPendingStemApplied?: () => void
}
export function StudioWorkspace({ wallet, inactive = false, pendingStem, onPendingStemApplied }: Props) {
  const { busy: walletBusy, connectSession, setPickerOpen } = useWallet()
  const focusPart = useRef<number | null>(null)
  const prevSelectedRef = useRef<Stem[]>([])
  const mixRef = useRef<Arrangement | undefined>(undefined)
  const walletAccountRef = useRef(wallet?.account)
  walletAccountRef.current = wallet?.account
  const [ordersOpen, showOrders] = useState(location.hash === '#orders')
  const [review, setReview] = useState(false)
  const [catalog, set] = useState<Stem[]>([])
  const [selected, choose] = useState<Stem[]>([])
  const [sources, load] = useState<MonoSource[]>([])
  const [audioBusy, setAudioBusy] = useState(false)
  const [mix, change] = useState<Arrangement>()
  const [error, fail] = useState('')
  const [retry, refresh] = useState(0)
  const [client, setClient] = useState('Northstar'),
    [campaign, setCampaign] = useState('Northstar Spring')
  const [start, from] = useState(() => utc(Date.now())),
    [end, until] = useState(() => utc(Date.now() + 365 * 86400000))
  const [recuts, toggle] = useState(true)
  const [busy, wait] = useState(false)
  const [active, open] = useState<Journal>()
  useEffect(() => {
    if (active) window.scrollTo(0, 0)
  }, [active])
  const [local, recent] = useState<Journal[]>([])
  const [remote, more] = useState<Awaited<ReturnType<typeof history>>>([])
  const [session] = useState(randomId)
  const updateMix = useCallback((next: Arrangement | undefined) => {
    mixRef.current = next
    change(next)
  }, [])
  useEffect(() => {
    if (active && active.account !== wallet?.account) open(undefined)
  }, [wallet, active])
  useEffect(() => {
    let closed = false
    fail('')
    prevSelectedRef.current = []
    load([])
    updateMix(undefined)
    setReview(false)
    list(retry > 0)
      .then((data) => {
        const requested = new URLSearchParams(location.search).get('stem')
        const choices = parts.map((_, i) => {
          const rows = data.filter((s) => s.grant.slot === i)
          const item =
            (requested ? rows.find((s) => s.id === requested) : undefined) ??
            rows.find(
              (s) => s.seeded && s.grant.allowedFlags === 127 && s.grant.payee !== walletAccountRef.current,
            ) ??
            rows.find((s) => s.grant.payee !== walletAccountRef.current) ??
            rows[0]
          if (!item) throw Error('No active ' + parts[i] + ' recording.')
          return item
        })
        if (!closed) {
          set(data)
          choose(choices)
          const earliest = Math.max(...choices.map((s) => Number(s.grant.validFrom)))
          const cutoff = Math.min(...choices.map((s) => Number(s.grant.validUntil)))
          from((current) =>
            Number(seconds(current)) < earliest ? utc(Math.ceil(earliest / 60) * 60000) : current,
          )
          until((current) => (Number(seconds(current)) > cutoff ? utc(cutoff * 1000) : current))
          if (requested) {
            const url = new URL(location.href)
            url.searchParams.delete('stem')
            window.history.replaceState(null, '', url)
            if (!choices.some((s) => s.id === requested))
              fail('This recording is not active. Check the start and end dates.')
          }
        }
      })
      .catch((e) => {
        if (!closed) fail(issue(e))
      })
    return () => {
      closed = true
    }
  }, [retry, updateMix])
  useEffect(() => {
    if (!pendingStem || !selected.length) return
    fail('')
    setReview(false)
    open(undefined)
    set((prev) => (prev.some((s) => s.id === pendingStem.id) ? prev : [pendingStem, ...prev]))
    if (selected[pendingStem.grant.slot]?.id !== pendingStem.id) {
      load([])
      setAudioBusy(true)
      choose((prev) => prev.map((x, idx) => (idx === pendingStem.grant.slot ? pendingStem : x)))
    }
    const url = new URL(location.href)
    if (url.searchParams.has('stem')) {
      url.searchParams.delete('stem')
      window.history.replaceState(null, '', url)
    }
    onPendingStemApplied?.()
  }, [pendingStem, selected, onPendingStemApplied])

  useEffect(() => {
    if (inactive || pendingStem || !selected.length) return
    const requested = new URLSearchParams(location.search).get('stem')
    if (!requested) return
    let closed = false
    const applyStem = (target: Stem) => {
      if (closed) return
      fail('')
      setReview(false)
      open(undefined)
      if (selected[target.grant.slot]?.id !== target.id) {
        load([])
        setAudioBusy(true)
        choose((prev) => prev.map((x, idx) => (idx === target.grant.slot ? target : x)))
      }
      const url = new URL(location.href)
      url.searchParams.delete('stem')
      window.history.replaceState(null, '', url)
    }
    const existing = catalog.find((s) => s.id === requested)
    if (existing) {
      applyStem(existing)
    } else {
      void list(true)
        .then((fresh) => {
          if (closed) return
          set(fresh)
          const found = fresh.find((s) => s.id === requested)
          if (found) {
            applyStem(found)
          } else {
            const url = new URL(location.href)
            url.searchParams.delete('stem')
            window.history.replaceState(null, '', url)
            fail('This recording is not active. Check the start and end dates.')
          }
        })
        .catch(() => {})
    }
    return () => {
      closed = true
    }
  }, [inactive, pendingStem, selected.length, catalog])

  useEffect(() => {
    let closed = false
    if (!selected.length) {
      prevSelectedRef.current = []
      load([])
      updateMix(undefined)
      setAudioBusy(false)
      return
    }
    setAudioBusy(true)
    Promise.all(selected.map(audio))
      .then((data) => {
        if (!closed) {
          let nextMix: Arrangement
          if (prevSelectedRef.current.length === selected.length && mixRef.current) {
            let merged = mixRef.current
            for (let i = 0; i < selected.length; i++) {
              if (prevSelectedRef.current[i]?.id !== selected[i]?.id) {
                merged = replaceTrack(merged, i, data[i]!.frames)
              }
            }
            nextMix = merged
          } else {
            nextMix = originalMix(data)
          }
          prevSelectedRef.current = selected
          updateMix(nextMix)
          load(data)
          setAudioBusy(false)
        }
      })
      .catch((e) => {
        if (!closed) {
          setAudioBusy(false)
          fail(issue(e))
        }
      })
    return () => {
      closed = true
    }
  }, [selected, updateMix])
  useEffect(() => {
    let closed = false
    recent([])
    more([])
    if (wallet) {
      void import('./catalog/payment')
        .then(({ orders }) => orders.where('account').equals(wallet.account).reverse().sortBy('created'))
        .then((rows) => {
          if (!closed) recent(rows)
        })
        .catch(() => {
          if (!closed) fail('Cannot read local order history. Enable browser storage before checkout.')
        })
      void history(wallet.account)
        .then((rows) => {
          if (!closed) more(rows)
        })
        .catch(() => {})
    }
    return () => {
      closed = true
    }
  }, [wallet, active])
  const preview = selected.some((s) => s.id === s.grantSignature)
  const canCut = selected.every((s) => s.grant.allowedFlags & 64)
  const pricing = pricingSummary(selected, wallet?.account)
  const warnings = [...(mix ? blocked(selected, mix) : []), ...selectionWarnings(selected, wallet?.account)]

  if (
    review &&
    (selected.some(
      (s) =>
        Number(s.grant.validFrom) > Number(seconds(start)) ||
        Number(s.grant.validUntil) < Number(seconds(end)),
    ) ||
      !(Number(seconds(start)) < Number(seconds(end))))
  )
    warnings.push('Choose dates within every signed license window.')
  const total = pricing.overflow ? '' : formatXlm(pricing.totalStroops)
  const payLabel = busy
    ? 'Checking transaction…'
    : pricing.paidCount === 3
      ? 'Pay 3 musicians on Stellar Testnet'
      : pricing.paidCount === 2
        ? 'Pay 2 musicians on Stellar Testnet'
        : pricing.paidCount === 1
          ? 'Pay 1 musician on Stellar Testnet'
          : 'Pay musicians on Stellar Testnet'
  const pending = local.find((j) => !j.attempt && !j.expired)
  const pickers = selected.map((s, i) => (
    <div className="sg-part" key={s.id}>
      <select
        ref={(node) => {
          if (node && focusPart.current === i && !audioBusy) {
            if (document.activeElement === document.body) node.focus({ preventScroll: true })
            focusPart.current = null
          }
        }}
        aria-label={parts[i]}
        value={s.id}
        onChange={(e) => {
          focusPart.current = i
          load([])
          setAudioBusy(true)
          fail('')
          choose(selected.map((x, k) => (k === i ? catalog.find((y) => y.id === e.target.value)! : x)))
        }}
      >
        {catalog
          .filter((x) => x.grant.slot === i)
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.title} · {x.artistName} ·{' '}
              {isSelfOwned(x, wallet?.account) ? '0 XLM (Your stem)' : formatXlm(x.grant.minPrice) + ' XLM'}
            </option>
          ))}
      </select>
      <div className="sg-rules">
        {labels.map((name, k) =>
          s.grant.allowedFlags & (1 << k) ? null : <strong key={name}>{name} locked</strong>,
        )}
      </div>
    </div>
  ))
  const notice = error && (
    <div className="fc-band">
      <p role="alert">{error}</p>
      <button className="fc-btn fc-btn-secondary" onClick={() => refresh(retry + 1)}>
        Reload catalog
      </button>
    </div>
  )
  return (
    <>
      {active && (
        <Suspense fallback={<PageSkeleton variant="panel" label="Loading order…" />}>
          <Delivery key={active.txHash} entry={active} wallet={wallet} close={() => open(undefined)} />
        </Suspense>
      )}
      <div hidden={!!active}>
        <StudioHeading
          title={review ? 'Review license' : 'Licensing studio'}
          actions={
            !!selected.length && (
              <div className="sg-row">
                {!review && <strong>{total || '0'} XLM</strong>}
                <button
                  type="button"
                  className={'fc-btn ' + (review ? 'fc-btn-secondary' : 'fc-btn-primary')}
                  disabled={busy || (!review && (!mix || audioBusy))}
                  onClick={() => {
                    setReview(!review)
                    window.scrollTo(0, 0)
                  }}
                >
                  {review ? 'Back to mix' : 'Review license'}
                </button>
              </div>
            )
          }
        >
          {!review && <p>Choose stems and preview your mix.</p>}
        </StudioHeading>
        {notice}
        {!selected.length && !error && (
          <p className="fc-band" role="status">
            Loading recordings…
          </p>
        )}
        {!!selected.length && (
          <fieldset disabled={busy}>
            <div hidden={review}>
              {audioBusy && (
                <p role="status" className="fc-band">
                  Loading recordings…
                </p>
              )}
              {!audioBusy && !sources.length && <div className="fc-band sg-grid">{pickers}</div>}
              {sources.length === 3 && mix && (
                <Studio
                  key={selected.map((x) => x.id).join()}
                  sources={sources}
                  initialArrangement={mix}
                  orderId={session}
                  reviewing={review || !!active || inactive}
                  credits={pickers}
                  onChange={updateMix}
                />
              )}
            </div>
            {warnings.map((w) => (
              <p role="alert" key={w}>
                {w}
              </p>
            ))}
            <section hidden={!review} className="fc-band sg-checkout">
              <div className="sg-form">
                <h2>Campaign brief</h2>
                <label>
                  Client
                  <input maxLength={40} value={client} onChange={(e) => setClient(e.target.value)} />
                </label>
                <label>
                  Campaign
                  <input maxLength={60} value={campaign} onChange={(e) => setCampaign(e.target.value)} />
                </label>
                <label>
                  Starts · UTC
                  <input type="datetime-local" value={start} onChange={(e) => from(e.target.value)} />
                </label>
                <label>
                  Ends · UTC
                  <input type="datetime-local" value={end} onChange={(e) => until(e.target.value)} />
                </label>
                <div className="sg-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={canCut && recuts}
                      disabled={!canCut}
                      onChange={(e) => toggle(e.target.checked)}
                    />
                    Allow 6s recuts
                  </label>
                </div>
              </div>
              <div>
                <h2>Musician payouts</h2>
                {selected.map((s, i) => {
                  const self = isSelfOwned(s, wallet?.account)
                  const priceText = self ? '0 XLM (Your stem)' : formatXlm(s.grant.minPrice) + ' XLM'
                  return (
                    <div className="sg-pay" key={s.id}>
                      <div>
                        <strong>
                          {parts[i]} · {s.title}
                        </strong>
                        <p className="sp-field-hint">
                          {s.artistName} · {s.grant.payee.slice(0, 5)}…{s.grant.payee.slice(-5)}
                        </p>
                      </div>
                      <span className={self ? 'sg-self-price' : undefined}>{priceText}</span>
                      <ActionDialog
                        label="View terms"
                        title={s.title + ' · ' + s.artistName}
                        description={parts[i] + ' · ' + priceText}
                      >
                        <h3>License period · UTC</h3>
                        <p>
                          {utc(Number(s.grant.validFrom) * 1000).replace('T', ' ')} to{' '}
                          {utc(Number(s.grant.validUntil) * 1000).replace('T', ' ')}
                        </p>
                        <h3>Permissions</h3>
                        <p>{labels.filter((_, k) => s.grant.allowedFlags & (1 << k)).join(', ') || 'None'}</p>
                        <h3>Agreement</h3>
                        <p className="terms-copy">{s.agreement}</p>
                        <h3>Payout address</h3>
                        <code>{s.grant.payee}</code>
                      </ActionDialog>
                    </div>
                  )
                })}
                <div className="sg-pay">
                  <strong>Total before network fee</strong>
                  <b>{total || '0'} XLM</b>
                </div>
                {pricing.selfCount > 0 && pricing.paidCount > 0 && (
                  <p className="sg-self-note">
                    Self-owned {pricing.selfCount === 1 ? 'stem is' : 'stems are'} included at 0 XLM with zero
                    self-transfer.
                  </p>
                )}
                <button
                  className="fc-btn fc-btn-primary mt-4"
                  disabled={
                    preview ||
                    audioBusy ||
                    !wallet ||
                    !review ||
                    !mix ||
                    !!warnings.length ||
                    !campaign.trim() ||
                    !client.trim() ||
                    !!pending
                  }
                  onClick={async () => {
                    if (!wallet || !mix) return
                    wait(true)
                    fail('')
                    try {
                      const { checkout } = await import('./catalog/payment')
                      open(
                        await checkout(
                          wallet,
                          selected,
                          sources,
                          mix,
                          client,
                          campaign,
                          seconds(start),
                          seconds(end),
                          canCut && recuts,
                        ),
                      )
                    } catch (e) {
                      fail(issue(e))
                    } finally {
                      wait(false)
                    }
                  }}
                >
                  {payLabel}
                </button>
                {preview && (
                  <p className="sp-field-hint">Open the hosted Studio to connect a wallet.</p>
                )}
                {!wallet && !preview && (
                  <div className="sg-wallet-cta">
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      disabled={walletBusy}
                      onClick={() => void connectSession()}
                    >
                      {walletBusy ? 'Activating…' : 'Use Testnet wallet'}
                    </button>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      onClick={() => setPickerOpen(true)}
                    >
                      Connect wallet
                    </button>
                    <span className="sp-field-hint">Playback is free.</span>
                  </div>
                )}
                {pending && (
                  <button className="fc-btn fc-btn-secondary" onClick={() => open(pending)}>
                    Resume pending transaction
                  </button>
                )}
              </div>
            </section>
          </fieldset>
        )}
      </div>
      {wallet && (
        <div className="fc-band">
          <ActionDialog
            label="Recent orders"
            description="Orders for the connected wallet."
            open={ordersOpen}
            onOpenChange={showOrders}
          >
            <div className="action-list">
              {local.map((j) => (
                <p key={j.txHash}>
                  <button
                    className="fc-btn fc-btn-secondary"
                    onClick={() => {
                      showOrders(false)
                      open(j)
                    }}
                  >
                    {j.brief.label} · {j.txHash.slice(0, 10)}
                  </button>
                </p>
              ))}
              {remote
                .filter((r) => !local.some((j) => j.txHash === r.tx_hash))
                .map((r) => (
                  <p key={r.tx_hash}>
                    <a className="fc-btn fc-btn-secondary fc-btn-sm" href={testnetTxUrl(r.tx_hash)}>
                      Ledger {r.ledger}
                    </a>{' '}
                    · Open the original browser for private terms.
                  </p>
                ))}
              {!local.length && !remote.length && <p>No saved orders for this wallet.</p>}
            </div>
          </ActionDialog>
        </div>
      )}
    </>
  )
}
