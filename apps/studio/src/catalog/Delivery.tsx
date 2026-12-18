import { RecordingCover } from './RecordingCover'
import { useEffect, useMemo, useState } from 'react'
import {
  IconArrowLeft, IconCheck, IconExternalLink, Fingerprint,
  StudioHeading, StatusBadge, reviewKit, openVerifier, testnetTxUrl,
} from '@stemproof/ui'
import { paymentSummary, type PayoutWallet } from '@stemproof/stellar'
import { Turntable } from '../timeline/Turntable'
import { LicenseFace, PayoutTotal } from './LicenseFace'
import { formatXlm, totalStroops } from '../orders/money'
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
  const payment = useMemo(() => j.attempt?.stage === 'confirmed'
    ? paymentSummary(j.order, j.attempt, j.digest) : undefined, [j.order, j.attempt, j.digest])
  const ready = !!j.proof && !!j.masters
  const steps = [
    { name: 'Stellar payment', done: !!payment },
    { name: 'Lossless recordings', done: !!j.masters },
    { name: 'Offline evidence', done: ready },
  ]
  const currentStep = steps.findIndex(step => !step.done)
  const progress = j.expired ? 'Expired' : j.attempt?.stage === 'failed' ? 'Failed' : error ? 'Needs review' : 'Checking'
  return (
    <>
      <StudioHeading title={j.brief.label} actions={
        <button className="fc-btn fc-btn-secondary" onClick={close} disabled={busy}>
          <IconArrowLeft size={16} />{returnLabel}
        </button>
      }>
        <Turntable />
        <div className="sg-row sg-audio-quality" role="status">
          {payment && <StatusBadge tone="pass">Settled · Ledger {j.attempt?.ledger}</StatusBadge>}
          {j.masters && <StatusBadge tone="pass">Verified Lossless Master</StatusBadge>}
        </div>
      </StudioHeading>
      <section className="fc-console license-sheet">
        <div className="license-delivery">
          <h2>WAV delivery</h2>
          <LicenseFace campaign={j.campaignName ?? j.brief.label} client={j.clientName ?? ''}
            frames={j.mix.masterFrames} recuts={j.order.privateTerms.every(t => t.flags & 64)} />
          <ol className="license-steps">
            {steps.map((step, index) => (
              <li key={step.name} aria-current={index === currentStep ? 'step' : undefined}>
                {step.done ? <IconCheck size={16} /> : <i aria-hidden="true" />}
                {step.name}
                <span>{step.done ? 'Complete' : index === currentStep ? progress : 'Waiting'}</span>
              </li>
            ))}
          </ol>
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
              <button className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => {
                  fail('')
                  refresh(retry + 1)
                }}
              >
                Retry verification
              </button>
            </p>
          )}
          {ready && (
            <>
              <p>Share the private WAV only with the named recipient.</p>
              <div className="license-downloads">
                <button
                  className="fc-btn fc-btn-primary"
                  disabled={busy || wallet?.account !== j.account}
                  onClick={() => exportFile(false)}
                >
                  {busy ? 'Signing…' : 'Sign & download licensed WAV'}
                </button>
                <details className="sg-details">
                  <summary>Offline review files</summary>
                  <p>Send the brief and trust files separately from the WAV.</p>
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
        </div>
        <div className="license-payouts">
          <h2>Musician payouts</h2>
          {payment?.transfers.length ? (
            <>
              {payment.transfers.map(t => {
                const selfOwned = t.payee === j.order.purchase.payer
                const stem = j.stems[t.slot]!
                return (
                  <div className="sg-pay license-transfer" data-slot={t.slot} key={t.slot}>
                    <RecordingCover stem={stem} />
                    <div>
                      <strong>{stem.artistName} · {stem.title}</strong>
                      <Fingerprint label="Payout wallet" value={t.payee} />
                    </div>
                    <div className="license-change">
                      <b className={selfOwned ? 'sg-self-price' : 'license-amount'}>
                        {selfOwned ? '0 XLM (Your stem)' : '+' + formatXlm(t.price) + ' XLM'}
                      </b>
                      <span className="sp-mono">{selfOwned ? 'No self-transfer · bound in signed license'
                        : formatXlm(t.before) + ' → ' + formatXlm(t.after) + ' XLM'}</span>
                    </div>
                  </div>
                )
              })}
              <PayoutTotal amounts={payment.transfers.map(t => ({ slot: t.slot, priceStroops: t.price }))}
                total={totalStroops(payment.transfers.map(t => t.price))} label="Paid to musicians" />
            </>
          ) : (
            <p className="sp-field-hint">{payment ? 'Payout balances unavailable for this receipt.'
              : 'Payouts appear after settlement.'}</p>
          )}
          {payment && <p className="license-fee">Network fee <span>{formatXlm(payment.feeStroops)} XLM</span></p>}
          <div className="license-evidence">
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href={testnetTxUrl(j.txHash)}
              target="_blank" rel="noreferrer">
              View transaction <IconExternalLink size={14} />
            </a>
            <Fingerprint label="Transaction" value={j.txHash} />
          </div>
        </div>
      </section>
    </>
  )
}
