import { useEffect, useState } from 'react'
import { Fingerprint, StudioHeading, StatusBadge, reviewKit, openVerifier, testnetTxUrl } from '@stemproof/ui'
import { paymentSummary, type PayoutWallet } from '@stemproof/stellar'
import { formatXlm } from '../orders/money'
import { download, enc, issue } from './api'
import { recover, sign, type Journal } from './payment'

type Props = { returnLabel?: string; wallet: PayoutWallet | undefined }

export function Delivery({ entry, wallet, close, returnLabel = 'Back to studio' }: Props & { entry: Journal; close: () => void }) {
  const [j, set] = useState(entry),
    [status, message] = useState(''),
    [error, fail] = useState('')
  const [retry, refresh] = useState(0),
    [busy, wait] = useState(false),
    [file, save] = useState<File>()
  useEffect(() => {
    const ctrl = new AbortController()
    if (!wallet || wallet.account !== entry.account) return
    void recover(entry, wallet, ctrl.signal, set, message).catch((e) => {
      if (!ctrl.signal.aborted) {
        message('')
        fail(issue(e))
      }
    })
    return () => ctrl.abort()
  }, [entry, retry, wallet])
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
    <>
      <StudioHeading
        title={j.brief.label}
        actions={
          <button className="fc-btn fc-btn-secondary" onClick={close} disabled={busy}>
            {returnLabel}
          </button>
        }
      >
        {j.masters && (
          <div className="sg-row sg-audio-quality" role="status">
            <StatusBadge tone="pass">Verified Lossless Master</StatusBadge>
          </div>
        )}
      </StudioHeading>
      <section className="fc-band sg-form">
        <div className="sg-row">
          <a
            className="fc-btn fc-btn-secondary fc-btn-sm"
            href={testnetTxUrl(j.txHash)}
            target="_blank"
            rel="noreferrer"
          >
            View transaction
          </a>
          <Fingerprint label="Transaction" value={j.txHash} />
        </div>
        {j.attempt?.stage === 'confirmed' && (
          <>
            <div>
              <StatusBadge tone="pass">Settled · Ledger {j.attempt.ledger}</StatusBadge>
            </div>
            {paymentSummary(j.order, j.attempt, j.digest).transfers.map((t) => {
              const selfOwned = t.payee === j.order.purchase.payer
              return (
                <div className="sg-pay" key={t.slot}>
                  <span>
                    {j.stems[t.slot]?.artistName}
                    {selfOwned && j.stems[t.slot]?.title ? ' · ' + j.stems[t.slot]?.title : ''}
                  </span>
                  {selfOwned ? (
                    <b className="sg-self-price">0 XLM (Your stem)</b>
                  ) : (
                    <b>+{formatXlm(t.price)} XLM</b>
                  )}
                  <Fingerprint label="Payout wallet" value={t.payee} />
                  <span className="sp-mono">
                    {selfOwned
                      ? 'No self-transfer · bound in signed license'
                      : formatXlm(t.before) + ' → ' + formatXlm(t.after) + ' XLM'}
                  </span>
                </div>
              )
            })}
          </>
        )}
        <p role="status">{status}</p>
        {!j.proof && !j.expired && (
          <a
            className="fc-btn fc-btn-secondary sg-demo-link"
            href="#listen"
            target="_blank"
            rel="noopener noreferrer"
          >
            Open offline demo in new tab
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
        {j.proof && j.masters && (
          <>
            <p>Share the private WAV only with the named recipient.</p>
            <div className="sg-row">
              <button
                className="fc-btn fc-btn-primary"
                disabled={busy || wallet?.account !== j.account}
                onClick={() => exportFile(false)}
              >
                {busy ? 'Signing…' : 'Sign & download licensed WAV'}
              </button>
              <details className="sg-details">
                <summary>Offline review files</summary>
              <button
                className="fc-btn fc-btn-secondary"
                onClick={() => download('brief.json', enc(j.brief))}
              >
                Download brief.json
              </button>
              <button
                className="fc-btn fc-btn-secondary"
                onClick={() => download('review-kit.spteam', reviewKit(j.setup.policy, j.setup.validators))}
              >
                Download review kit
              </button>
              <a className="fc-btn fc-btn-secondary" href="./downloads/verifier.html" download>Offline verifier</a>
              </details>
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
                <button
                  className="fc-btn fc-btn-secondary"
                  onClick={() =>
                    openVerifier({
                      wav: file,
                      brief: new File([enc(j.brief)], 'brief.json', { type: 'application/json' }),
                      policy: new File([j.setup.policy], 'policy.json', { type: 'application/json' }),
                      validators: new File([j.setup.validators], 'validators.toml', { type: 'text/plain' }),
                    })
                  }
                >
                  Open in verifier
                </button>
              )}

            </div>
          </>
        )}
      </section>
    </>
  )
}
