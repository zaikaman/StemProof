import { reviewCompliance } from '../../../../packages/privateReview.ts'
import './compliance.css'
import type { Input } from '../../../../circuits/private-terms/prove'

import { ActionDialog } from '@stemproof/ui'
import { OrderSummary } from './OrderSummary'
import { RecordingCover } from './RecordingCover'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  IconArrowLeft, IconCheck, IconChevronDown, IconDownload, IconExternalLink, IconFile,
  IconFolder, IconLayers, IconShieldCheck, Fingerprint,
  StudioHeading, StatusBadge, purchaseFileName, purchaseReference, reviewKit, openVerifier, rootHref, testnetTxUrl,
} from '@stemproof/ui'
import { paymentSummary, type PayoutWallet } from '@stemproof/stellar'
import { Turntable } from '../timeline/Turntable'
import { LicenseFace, PayoutTotal } from './LicenseFace'
import { formatXlm, totalStroops } from '../orders/money'
import { download, enc, issue } from './api'
import { exportEdition, recover, type Journal } from './payment'
import { recutEligibility } from '../recut/eligibility'
import type { Mode } from '../export/eligibility'

type Props = { returnLabel?: string; wallet: PayoutWallet | undefined; refreshOrders?: () => void }

function ReviewFiles({ j }: { j: Journal }) {
  const fileBrief = purchaseFileName(j.txHash, 'brief')
  const kit = purchaseFileName(j.txHash, 'review-kit')
  return (
    <details className="license-review">
      <summary><IconFolder size={18} />Offline review files<IconChevronDown size={18} /></summary>
      <p>Send the brief and review kit separately from the WAV. The kit contains the trust policy and validator list.</p>
      <div className="review-files">
        <button type="button" aria-label={'Download campaign brief, ' + fileBrief}
          onClick={() => download(fileBrief, enc(j.brief))}>
          <IconFile size={20} />
          <span>Campaign brief<small>{fileBrief}</small></span>
          <IconDownload size={17} />
        </button>
        <button type="button" aria-label={'Download review kit, ' + kit}
          onClick={() => download(kit, reviewKit(j.setup.policy, j.setup.validators))}>
          <IconLayers size={20} />
          <span>Review kit<small>{kit}</small></span>
          <IconDownload size={17} />
        </button>
        <a href="./downloads/verifier.html" download aria-label="Download offline verifier, verifier.html">
          <IconShieldCheck size={20} />
          <span>Offline verifier<small>verifier.html</small></span>
          <IconDownload size={17} />
        </a>
      </div>
    </details>
  )
}

export function Delivery({ entry, wallet, close, returnLabel = 'Back to studio', refreshOrders }: Props & { entry: Journal; close: () => void }) {
  const [j, set] = useState(entry),
    [status, message] = useState(''),
    [error, fail] = useState('')
  const [retry, refresh] = useState(0),
    [busy, wait] = useState(false),
    [file, save] = useState<File>()
  useEffect(() => {
    const ctrl = new AbortController()
    if (!wallet || wallet.account !== entry.account) return
    void recover(entry, wallet, ctrl.signal, (next) => {
      set(next)
      if (next.proof) refreshOrders?.()
    }, message).catch((e) => {
      if (!ctrl.signal.aborted) {
        message('')
        fail(issue(e))
      }
    })
    return () => ctrl.abort()
  }, [entry, retry, wallet, refreshOrders])
  async function exportFile(recut: boolean, mode: Mode) {
    if (!wallet) return
    wait(true)
    fail('')
    try {
      const { bytes, digest,reference } = await exportEdition(j, wallet, recut, mode)
      set({...j,editionDigest:reference,masterDigest:digest})
      const name = purchaseFileName(j.txHash, mode, { recut, digest })
      const next = new File([bytes], name, { type: mode === 'backup' ? 'application/octet-stream' : 'audio/wav' })
      save(next)
      download(name, bytes)
    } catch (e) {
      fail(issue(e))
    } finally {
      wait(false)
    }
  }
  const payment = useMemo(() => j.attempt?.stage === 'confirmed'
    ? paymentSummary(j.order, j.attempt, j.digest) : undefined, [j.order, j.attempt, j.digest])
  const settledLedger = j.attempt?.stage === 'confirmed' ? j.attempt.ledger : j.proof && j.ledger ? j.ledger : undefined
  const isSettled = !!payment || !!settledLedger
  const ready = !!j.proof && !!j.masters
  const awaitingArchive = isSettled && !!j.masters && !j.proof && !j.expired && !error
  const steps = [
    { name: 'Stellar payment', done: isSettled },
    { name: 'Lossless recordings', done: !!j.masters },
    { name: 'Offline evidence', done: ready },
  ]
  const currentStep = steps.findIndex(step => !step.done)
  const progress = j.expired ? 'Expired' : j.attempt?.stage === 'failed' ? 'Failed' : error ? 'Needs review' : awaitingArchive ? 'Archive pending' : 'Checking'
  const recut = useMemo(() => {
    if (j.mix.masterFrames < 288000) {
      return { allowed: false, blockers: ['The mix must last at least six seconds.'] }
    }
    return recutEligibility(j.mix, j.order.privateTerms.map((terms, slot) => ({
      flags: terms.flags,
      frames: j.masters?.[slot]?.frames ?? j.stems[slot]?.frames ?? 0,
      label: j.stems[slot]?.artistName ?? 'Track ' + (slot + 1),
    })))
  }, [j.mix, j.masters, j.order.privateTerms, j.stems])
  return (
    <>
      <StudioHeading title={j.brief.label} actions={
        <button className="fc-btn fc-btn-secondary" onClick={close} disabled={busy}>
          <IconArrowLeft size={16} />{returnLabel}
        </button>
      }>
        <Turntable />
        <div className="sg-row sg-audio-quality" role="status">
          {settledLedger && <StatusBadge tone="pass">Settled · Ledger {settledLedger}</StatusBadge>}
          {j.masters && <StatusBadge tone="pass">Verified Lossless Master</StatusBadge>}
        </div>
      </StudioHeading>
      <section className="fc-console license-sheet license-receipt">
        <div className="license-delivery">
          <h2>WAV delivery</h2>
          <LicenseFace campaign={j.campaignName ?? j.brief.label} client={j.clientName ?? ''}
            frames={j.mix.masterFrames} recuts={recut.allowed}
            recutNote={recut.allowed ? undefined : recut.blockers[0]} />
          <ol className="license-steps">
            {steps.map((step, index) => (
              <li key={step.name} aria-current={index === currentStep ? 'step' : undefined}>
                {step.done ? <IconCheck size={16} /> : <i aria-hidden="true" />}
                {step.name}
                <span>{step.done ? 'Complete' : index === currentStep ? progress : 'Waiting'}</span>
              </li>
            ))}
          </ol>
          {awaitingArchive ? (
            <div className="license-archive">
              <div className="license-archive-head">
                <StatusBadge tone="info">Archive pending</StatusBadge>
                <strong>Waiting for the Stellar archive</strong>
              </div>
              <p role="status" aria-live="polite">
                {status || 'Checking the archive checkpoint for this payment.'}
              </p>
              <p>
                Your payment and lossless recordings are confirmed. What remains: verify the archive receipt for
                this transaction, then unlock the private licensed WAV, listening WAV and private evidence backup.
              </p>
              <p>
                You can leave this page while the archive catches up. The settled order stays in this browser. To
                resume, connect the same wallet and open <a href="#library">Purchased library</a>, then choose{' '}
                <strong>Resume verification</strong>. In Studio, Recent orders opens the same purchase.
              </p>
            </div>
          ) : (
            <p role="status">{status}</p>
          )}
          {!j.proof && !j.expired && (
            <a
              className="fc-btn fc-btn-secondary sg-demo-link"
              href={rootHref('#listen')}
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
              <p>The private licensed WAV, 6s recut and private evidence backup contain original recordings and agreements. Share only with the named recipient. Purchase reference: <code>{purchaseReference(j.txHash)}</code></p>
              <div className="license-downloads">
                <button
                  className="fc-btn fc-btn-primary"
                  disabled={busy || wallet?.account !== j.account}
                  onClick={() => exportFile(false, 'private')}
                >
                  {busy ? 'Signing…' : 'Sign & download private licensed WAV'}
                </button>
                <button
                  className="fc-btn fc-btn-secondary"
                  disabled={busy || wallet?.account !== j.account}
                  onClick={() => exportFile(false, 'listening')}
                >
                  Download listening WAV
                </button>
                <button
                  className="fc-btn fc-btn-secondary"
                  disabled={busy || wallet?.account !== j.account}
                  onClick={() => exportFile(false, 'backup')}
                >
                  Download private evidence backup
                </button>
                {j.mix.masterFrames >= 288000 && (
                  <button
                    className="fc-btn fc-btn-secondary"
                    disabled={busy || wallet?.account !== j.account || !recut.allowed}
                    title={recut.allowed ? undefined : recut.blockers.join(' ')}
                    onClick={() => exportFile(true, 'private')}
                  >
                    Download 6s private licensed WAV
                  </button>
                )}
                {file && (
                  <button
                    className="fc-btn fc-btn-secondary"
                    onClick={() =>
                      openVerifier({
                        origin: 'studio',
                        wav: file,
                        brief: new File([enc(j.brief)], purchaseFileName(j.txHash, 'brief'), { type: 'application/json' }),
                        policy: new File([j.setup.policy], 'policy.json', { type: 'application/json' }),
                        validators: new File([j.setup.validators], 'validators.toml', { type: 'text/plain' }),
                      })
                    }
                  >
                    Open in verifier
                  </button>
                )}
              </div>
              {!recut.allowed && <p className="sp-field-hint">6s recut unavailable: {recut.blockers[0]}</p>}
              <p className="sp-field-hint">Use the audio-only listening WAV for playback and authorized distribution.</p>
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
                      <span className="sp-mono">{selfOwned ? 'Licensed without a self-transfer'
                        : formatXlm(t.before) + ' → ' + formatXlm(t.after) + ' XLM'}</span>
                    </div>
                  </div>
                )
              })}
              <PayoutTotal amounts={payment.transfers.map(t => ({ slot: t.slot, priceStroops: t.price }))}
                total={totalStroops(payment.transfers.map(t => t.price))} label="Paid to musicians" />
            </>
          ) : (
            <p className="sp-field-hint">{isSettled ? 'Payout balances unavailable for this receipt.'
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
        <OrderSummary entry={j}/>
          {ready && <ReviewFiles j={j} />}
      </section>
    </>
  )
}

export function ViewKeyExport({
  opening,
  orderId,
  onExported,
}: {
  opening: Uint8Array
  orderId: string
  onExported?: (ref: string) => void
}) {
  const [message, setMessage] = useState('')
  async function copy() {
    try {
      const value=btoa(String.fromCharCode(...opening))
      await navigator.clipboard.writeText(value)
      setMessage('Copied. Clear the clipboard after sending it.')
    } catch { setMessage('Clipboard unavailable. Download the key instead.') }
  }
  return <ActionDialog label="Export auditor view key" description="Share only with the intended auditor. This file reveals one payout. Send it separately from the receipt.">
    <div className="conf-checkout">
      <Fingerprint label="Order" value={orderId} />
      <div className="conf-actions">
        <button type="button" className="fc-btn fc-btn-primary" onClick={()=>{
          const name = orderId + '.spview'
          download(name, opening)
          onExported?.(name)
        }}>Download .spview</button>
        <button type="button" className="fc-btn fc-btn-secondary" onClick={()=>void copy()}>Copy key</button>
        <button type="button" className="fc-btn fc-btn-secondary" onClick={async()=>{
          try {
            if(await navigator.clipboard.readText()===btoa(String.fromCharCode(...opening))) await navigator.clipboard.writeText('')
            setMessage('The key is no longer on the clipboard.')
          } catch {setMessage('Clear the clipboard manually in your device settings.')}
        }}>Clear copied key</button>
      </div>
      <p role="status">{message}</p>
    </div>
  </ActionDialog>
}

type ProofProps = {
  input?: (() => Input) | undefined
  brief: string
  order: string
  receipt?: Uint8Array | undefined
  onPrepared?: (bytes: Uint8Array) => void
  save?: (bytes: Uint8Array) => Promise<void>
  onDownloaded?: (ref: string) => void
}

export function ComplianceExport({ input, brief, order, receipt, onPrepared, save, onDownloaded }: ProofProps) {
  const [open, show] = useState(false)
  const worker = useRef<Worker | null>(null)
  const [progress, setProgress] = useState(0)
  const [status, message] = useState('')
  const [error, fail] = useState('')
  const [fresh, setFresh] = useState<Uint8Array>()
  const [saving, wait] = useState(false)
  const bundle = fresh ?? receipt
  const running = progress > 0 && progress < 100
  useEffect(() => () => worker.current?.terminate(), [])
  function stop() {
    worker.current?.terminate()
    worker.current = null
    setProgress(0)
  }
  function generate() {
    if (!input || worker.current) return
    fail('')
    message('')
    setFresh(undefined)
    try {
      const request = input()
      const w = new Worker(new URL('./zkWorker.ts', import.meta.url), { type: 'module' })
      worker.current = w
      setProgress(1)
      w.onerror = () => {
        stop()
        fail('Could not start the local prover. Retry or reopen Studio.')
      }
      w.onmessage = ({ data }) => {
        if (worker.current !== w) return
        if (data.error) {
          stop()
          fail(data.error)
          return
        }
        if (!data.proof) {
          setProgress(data.progress)
          return
        }
        stop()
        if (receipt) {
          const next = receipt.slice()
          next.set(data.proof)
          if (JSON.parse(reviewCompliance(next, brief)).reason !== 'ZK_PROOF_MATCH') {
            fail('The proof does not match this settlement. Check the brief and transfer.')
            return
          }
          setFresh(next)
        } else {
          onPrepared?.(data.proof)
        }
        setProgress(100)
        message(
          receipt
            ? 'Fresh proof verified. Your redacted file is ready.'
            : 'Proof ready. Close to review the payment before signing.',
        )
      }
      w.postMessage(request)
    } catch (e) {
      stop()
      fail(issue(e))
    }
  }
  return (
    <ActionDialog
      label={receipt ? 'Redacted compliance export' : 'Prepare campaign proof'}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          stop()
          message('')
          fail('')
        }
        show(next)
      }}
      wide
      description="This check covers one recording. Wallets, dates and granted edits remain public."
    >
      <div className="conf-checkout zk-export">
        <div className="zk-columns">
          <div>
            <strong>What stays hidden</strong>
            <p>Fee, price floor, client name and agreement text.</p>
          </div>
          <div>
            <strong>What is proven</strong>
            <p>The fee meets the signed minimum. Edits and use time fit the campaign brief.</p>
          </div>
        </div>
        <Fingerprint label="Brief commitment" value={brief} />
        <p>Send the commitment separately so the reviewer can check the intended campaign.</p>
        {progress > 0 && <progress aria-label="Proof generation" max={100} value={progress} />}
        <div role="status">
          {running
            ? progress < 40
              ? 'Checking proof files…'
              : 'Proving private terms on this device…'
            : status}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="conf-actions">
          {running ? (
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={() => {
                stop()
                message(receipt ? 'Proof regeneration cancelled. Existing receipt is unchanged.' : 'Cancelled. No payment sent.')
              }}
            >
              Cancel
            </button>
          ) : (
            <>
              {input && (
                <button
                  type="button"
                  className={receipt ? 'fc-btn fc-btn-secondary' : 'fc-btn fc-btn-primary'}
                  disabled={saving}
                  onClick={generate}
                >
                  {receipt ? 'Regenerate proof' : 'Generate proof'}
                </button>
              )}
              <button
                type="button"
                className="fc-btn fc-btn-secondary"
                onClick={() => download(order + '-brief.txt', new TextEncoder().encode(brief))}
              >
                Download commitment
              </button>
              {bundle && (
                <button
                  type="button"
                  className="fc-btn fc-btn-primary"
                  onClick={() => {
                    const name = order + '.stpf'
                    download(name, bundle)
                    onDownloaded?.(name)
                  }}
                >
                  Download redacted .stpf
                </button>
              )}
              {bundle && save && (
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary"
                  disabled={saving}
                  onClick={async () => {
                    wait(true)
                    fail('')
                    message('Approve private storage in your wallet…')
                    try {
                      await save(bundle)
                      message('Proof saved privately for this order.')
                    } catch (e) {
                      message('')
                      const reason = e instanceof Error ? e.message.trim() : ''
                      const formatted = reason ? (/[.!?]$/.test(reason) ? reason : reason + '.') : ''
                      fail(
                        formatted
                          ? `${formatted} Download the redacted file or retry.`
                          : 'Could not save. Download the redacted file or retry.',
                      )
                    } finally {
                      wait(false)
                    }
                  }}
                >
                  Save proof privately
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </ActionDialog>
  )
}
