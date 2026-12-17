import { useEffect, useState } from 'react'
import { Instrument, reviewKit, openVerifier, StatusBadge } from '@stemproof/ui'
import { paymentSummary, testnetTxUrl, type PayoutWallet } from '@stemproof/stellar'
import { Studio } from './timeline/Studio'
import { originalMix, randomId, type Arrangement } from './orders/project'
import { formatXlm, totalStroops } from './orders/money'
import type { MonoSource } from './media/import'
import {
  audio,
  download,
  enc,
  history,
  issue,
  labels,
  list,
  parts,
  seconds,
  utc,
  type Stem,
} from './catalog/api'
import { blocked, checkout, orders, recover, sign, type Journal } from './catalog/payment'

type Props = { wallet: PayoutWallet | undefined }
export function StudioWorkspace({ wallet }: Props) {
  const [catalog, set] = useState<Stem[]>([])
  const [selected, choose] = useState<Stem[]>([])
  const [sources, load] = useState<MonoSource[]>([])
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
  const [local, recent] = useState<Journal[]>([])
  const [remote, more] = useState<Awaited<ReturnType<typeof history>>>([])
  const [session] = useState(randomId)
  useEffect(() => {
    if (active && active.account !== wallet?.account) open(undefined)
  }, [wallet, active])
  useEffect(() => {
    let closed = false
    fail('')
    list()
      .then((data) => {
        const requested = new URLSearchParams(location.search).get('stem')
        const choices = parts.map((_, i) => {
          const rows = data.filter((s) => s.grant.slot === i)
          const item =
            rows.find((s) => s.id === requested) ??
            rows.find((s) => s.seeded && s.grant.allowedFlags === 127) ??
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
  }, [retry])
  useEffect(() => {
    let closed = false
    load([])
    change(undefined)
    if (selected.length)
      Promise.all(selected.map(audio))
        .then((data) => {
          if (!closed) {
            load(data)
            change(originalMix(data))
          }
        })
        .catch((e) => {
          if (!closed) fail(issue(e))
        })
    return () => {
      closed = true
    }
  }, [selected])
  useEffect(() => {
    let closed = false
    recent([])
    more([])
    if (wallet) {
      void orders
        .where('account')
        .equals(wallet.account)
        .reverse()
        .sortBy('created')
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
  const warnings = mix ? blocked(selected, mix) : []

  if (
    selected.some(
      (s) =>
        Number(s.grant.validFrom) > Number(seconds(start)) ||
        Number(s.grant.validUntil) < Number(seconds(end)),
    ) ||
    !(Number(seconds(start)) < Number(seconds(end)))
  )
    warnings.push('Choose dates within every signed license window.')
  if (
    new Set(selected.map((s) => s.grant.payee)).size !== selected.length ||
    new Set(selected.map((s) => s.grant.source)).size !== selected.length ||
    new Set(selected.map((s) => s.grant.musician)).size !== selected.length ||
    selected.some((s) => s.grant.payee === wallet?.account)
  )
    warnings.push('Choose three different recordings and payees, separate from the paying wallet.')
  let total = ''
  try {
    total = formatXlm(totalStroops(selected.map((s) => s.grant.minPrice)))
  } catch {
    warnings.push('The combined price exceeds the checkout limit.')
  }
  const pending = local.find((j) => !j.attempt && !j.expired)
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
      {active ? (
        <Delivery key={active.txHash} entry={active} wallet={wallet} close={() => open(undefined)} />
      ) : (
        <>
          {notice}
          {!selected.length && !error && (
            <p className="fc-band" role="status">
              Loading recordings…
            </p>
          )}
          {!!selected.length && (
            <fieldset disabled={busy}>
              <section className="fc-band sg-grid" aria-label="Catalog">
                {selected.map((s, i) => (
                  <div className="sg-part" key={i}>
                    <label>
                      <span className="sg-row">
                        <Instrument index={i} />
                        {parts[i]}
                        <span className="sp-mono">{formatXlm(s.grant.minPrice)} XLM</span>
                      </span>
                      <select
                        aria-label={parts[i]}
                        value={s.id}
                        onChange={(e) => {
                          fail('')
                          load([])
                          change(undefined)
                          choose(
                            selected.map((x, k) =>
                              k === i ? catalog.find((y) => y.id === e.target.value)! : x,
                            ),
                          )
                        }}
                      >
                        {catalog
                          .filter((x) => x.grant.slot === i)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.title} · {x.artistName} · {formatXlm(x.grant.minPrice)} XLM
                            </option>
                          ))}
                      </select>
                    </label>
                    <div className="sg-rules">
                      {labels
                        .slice(2)
                        .map((name, k) =>
                          s.grant.allowedFlags & (4 << k) ? (
                            <span key={name}>{name}</span>
                          ) : (
                            <strong key={name}>{name} locked</strong>
                          ),
                        )}
                    </div>
                  </div>
                ))}
              </section>
              {sources.length === 3 && (
                <Studio
                  key={selected.map((x) => x.id).join()}
                  sources={sources}
                  orderId={session}
                  credits={selected.map((s) => s.artistName + ' · ' + s.title)}
                  onChange={change}
                />
              )}
              {warnings.map((w) => (
                <p role="alert" key={w}>
                  {w}
                </p>
              ))}
              <section className="fc-band sg-checkout">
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
                  {selected.map((s, i) => (
                    <div className="sg-pay" key={s.id}>
                      <strong>
                        {s.artistName} · {parts[i]}
                      </strong>
                      <span>{formatXlm(s.grant.minPrice)} XLM</span>
                      <details>
                        <summary>Agreement & dates</summary>
                        <p>{s.agreement}</p>
                        <p>
                          {utc(Number(s.grant.validFrom) * 1000)} – {utc(Number(s.grant.validUntil) * 1000)}{' '}
                          UTC
                        </p>
                      </details>
                      <code className="sp-mono">{s.grant.payee}</code>
                    </div>
                  ))}
                  <div className="sg-pay">
                    <strong>Total before network fee</strong>
                    <b>{total} XLM</b>
                  </div>
                  <button
                    className="fc-btn fc-btn-primary mt-4"
                    disabled={
                      preview ||
                      !wallet ||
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
                    {busy ? 'Checking transaction…' : 'Pay 3 musicians on Stellar Testnet'}
                  </button>
                  {(!wallet || preview) && (
                    <p className="sp-field-hint">
                      {preview
                        ? 'Open the hosted Studio to connect a wallet.'
                        : 'Connect a wallet to pay. Playback is free.'}
                    </p>
                  )}
                  {pending && (
                    <button className="fc-btn fc-btn-secondary" onClick={() => open(pending)}>
                      Resume pending transaction
                    </button>
                  )}
                  {error && <p role="alert">{error}</p>}
                </div>
              </section>
            </fieldset>
          )}
        </>
      )}
      {wallet && (
        <details className="fc-band" open={location.hash === '#orders'}>
          <summary>Recent orders</summary>
          {local.map((j) => (
            <p key={j.txHash}>
              <button className="fc-btn fc-btn-secondary" onClick={() => open(j)}>
                {j.brief.label} · {j.txHash.slice(0, 10)}
              </button>
            </p>
          ))}
          {remote
            .filter((r) => !local.some((j) => j.txHash === r.tx_hash))
            .map((r) => (
              <p key={r.tx_hash}>
                <a href={testnetTxUrl(r.tx_hash)}>Ledger {r.ledger}</a> · Open the original browser for
                private terms.
              </p>
            ))}
          {!local.length && !remote.length && <p>No saved orders for this wallet.</p>}
        </details>
      )}
    </>
  )
}
function Delivery({ entry, wallet, close }: Props & { entry: Journal; close: () => void }) {
  const [j, set] = useState(entry),
    [status, message] = useState(''),
    [error, fail] = useState('')
  const [retry, refresh] = useState(0),
    [busy, wait] = useState(false),
    [file, save] = useState<File>()
  useEffect(() => {
    const ctrl = new AbortController()
    void recover(entry, ctrl.signal, set, message).catch((e) => {
      if (!ctrl.signal.aborted) fail(issue(e))
    })
    return () => ctrl.abort()
  }, [entry, retry])
  async function exportFile(recut: boolean) {
    if (!wallet) return
    wait(true)
    fail('')
    try {
      const bytes = await sign(j, wallet, recut)
      const name = recut ? 'recut.wav' : 'licensed.wav'
      save(new File([bytes], name, { type: 'audio/wav' }))
      download(name, bytes)
    } catch (e) {
      fail(issue(e))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="fc-band sg-form">
      <h2>{j.brief.label}</h2>
      <a className="sp-mono" href={testnetTxUrl(j.txHash)} target="_blank" rel="noreferrer">
        {j.txHash}
      </a>
      {j.attempt?.stage === 'confirmed' && (
        <>
          <div>
            <StatusBadge tone="pass">Settled · Ledger {j.attempt.ledger}</StatusBadge>
          </div>
          {paymentSummary(j.order, j.attempt, j.digest).transfers.map((t) => (
            <div className="sg-pay" key={t.slot}>
              <span>{j.stems[t.slot]?.artistName}</span>
              <b>+{formatXlm(t.price)} XLM</b>
              <code>{t.payee}</code>
              <span className="sp-mono">
                {formatXlm(t.before)} → {formatXlm(t.after)} XLM
              </span>
            </div>
          ))}
        </>
      )}
      <p role="status">{status}</p>
      {!j.proof && !j.expired && (
        <a href="#listen" target="_blank" rel="noopener noreferrer">
          Try the offline demo in another tab
        </a>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            onClick={() => {
              fail('')
              refresh(retry + 1)
            }}
          >
            Retry verification
          </button>
        </p>
      )}
      {j.proof && (
        <>
          <p>Private WAV includes the recordings and agreements. Share only with the named recipient.</p>
          <div className="sg-row">
            <button
              className="fc-btn fc-btn-primary"
              disabled={busy || wallet?.account !== j.account}
              onClick={() => exportFile(false)}
            >
              Sign & download licensed WAV
            </button>
            <button className="fc-btn fc-btn-secondary" onClick={() => download('brief.json', enc(j.brief))}>
              Download brief.json
            </button>
            <button
              className="fc-btn fc-btn-secondary"
              onClick={() => download('review-kit.spteam', reviewKit(j.setup.policy, j.setup.validators))}
            >
              Download review kit
            </button>
            {j.mix.masterFrames > 288000 && j.order.privateTerms.every((t) => t.flags & 64) && (
              <button
                className="fc-btn fc-btn-secondary"
                disabled={busy || wallet?.account !== j.account}
                onClick={() => exportFile(true)}
              >
                Create 6s recut
              </button>
            )}
            {file && (
              <button className="fc-btn fc-btn-secondary" onClick={() => openVerifier(file)}>
                Open in verifier
              </button>
            )}
          </div>
        </>
      )}
      <div>
        <button className="fc-btn fc-btn-secondary" onClick={close}>
          Back to studio
        </button>
      </div>
    </section>
  )
}
