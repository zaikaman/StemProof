import { confidentialOpening } from '@stemproof/generated/stemproof.js'
import { hex } from './api'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Fingerprint, IconArrowLeft, IconCheck, IconExternalLink, StudioHeading } from '@stemproof/ui'
import { testnetTxUrl } from '@stemproof/stellar'
import { describeSmartAccountError } from '../../../../packages/stellar/src/smartAccountWallet'
import { formatAssetAmount, totalStroops } from '../orders/money'
import { assetSymbolFor } from './rules'
import { LicenseFace, PayoutTotal } from './LicenseFace'
import type { DeliveryStep, Saved } from './arrangement'
import { PqKeyBadge } from './PqKeyStatus'
import { useWallet } from '../wallet/WalletContext'
import './studio-license.css'

const stages = {
  review: 'Review licenses',
  preparing: 'Prepare master',
  delivery: 'Licensed export',
}

function ReceiptCountdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now)
  const seconds = Math.ceil((deadline - now) / 1000)
  useEffect(() => {
    if (seconds <= 0) return
    const nextTick = deadline - (seconds - 1) * 1000
    const tick = setTimeout(() => setNow(Date.now()), Math.max(1, nextTick - Date.now()))
    return () => clearTimeout(tick)
  }, [deadline, seconds, now])
  return (
    <span role="timer">
      {seconds > 0 ? <>Next check in <strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong></> : 'Checking now…'}
    </span>
  )
}

export function LicenseScreen({ stage, busy, canPause, nextCheck, message, error, back, children }: {
  stage: keyof typeof stages
  busy: boolean
  canPause?: boolean
  nextCheck?: number | undefined
  message?: string | undefined
  error?: string | undefined
  back: () => void
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const walletCtx = useWallet()
  const smartAccount = walletCtx?.activeSmartAccount
  const displayError = error ? describeSmartAccountError(error) : undefined
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [stage])
  useEffect(() => {
    if (error || message) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [error, message])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy && !event.defaultPrevented && !document.querySelector('[aria-modal="true"]')) back()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [busy, back])
  const steps = ['Mix', 'License', 'Prepare', 'Download']
  const current = Object.keys(stages).indexOf(stage) + 1
  return (
    <section className="license-flow" aria-label="Studio licensing">
      <StudioHeading title={stages[stage]} headingRef={heading} actions={
        <button className="fc-btn fc-btn-secondary" disabled={busy && !canPause} onClick={back}>
          <IconArrowLeft size={16} />{busy && canPause ? 'Pause and return to mix' : 'Back to mix'}
        </button>
      }>
        <ol className="license-path" aria-label="Licensing progress">
          {steps.map((step, index) => (
            <li key={step} aria-current={index === current ? 'step' : undefined}>
              {index < current && <IconCheck size={14} />}{step}
            </li>
          ))}
        </ol>
      </StudioHeading>
      <div ref={feedback} className="license-feedback">
        {smartAccount && (
          <p className="sp-field-hint sp-mono" role="status">
            Campaign smart account active: {smartAccount.contractId.slice(0, 6)}…{smartAccount.contractId.slice(-4)} ·{' '}
            {formatAssetAmount(smartAccount.spent, smartAccount.assetSymbol)} / {formatAssetAmount(smartAccount.budgetCap, smartAccount.assetSymbol)} {smartAccount.assetSymbol}
          </p>
        )}
        {message && (
          <div className="license-status">
            <p role="status">{message}</p>
            {busy && nextCheck !== undefined && <ReceiptCountdown key={nextCheck} deadline={nextCheck} />}
          </div>
        )}
        {displayError && <p role="alert" className="sp-alert sp-alert-fail">{displayError}</p>}
      </div>
      <div inert={busy} aria-busy={busy}>{children}</div>
    </section>
  )
}

export function Receipt({ order }: { order: Saved }) {
  const purchase = order.order.purchase
  const items = purchase.items
  const assetSymbol = assetSymbolFor({ asset: purchase.asset, nativeSac: purchase.nativeSac })
  const amounts = items.map((item, slot) => ({ slot, priceStroops: item.price }))
  return (
    <div className="license-payouts">
      <h2>Musician payouts</h2>
      {items.map((item, i) => (
        <div className="receipt-row" key={i}>
          <div>
            <strong>{order.artists?.[i] || 'Recording ' + (i + 1)}</strong>
            <Fingerprint label={'Recording ' + (i + 1) + ' payout wallet'} value={item.payee} />
            {item.payeeMuxId != null && (
              <span className="sp-field-hint sp-mono" style={{ display: 'block', marginTop: 2 }}>
                Treasury routing ID {item.payeeMuxId}
              </span>
            )}
          </div>
          <span className="ar-price">
            {item.payee === order.account ? 'Yours · 0' : formatAssetAmount(item.price, assetSymbol)} {assetSymbol}
          </span>
        </div>
      ))}
      <PayoutTotal amounts={amounts} total={totalStroops(items.map(i => i.price))} label="Total before fees" assetSymbol={assetSymbol} />
      <div className="mt-2">
        <PqKeyBadge owner={order.account} roleLabel="ML-DSA-44" />
      </div>
      <a className="fc-btn fc-btn-secondary fc-btn-sm" href={testnetTxUrl(order.txHash)} target="_blank" rel="noreferrer">
        View Testnet transaction <IconExternalLink size={14} />
      </a>
    </div>
  )
}

const checks = [
  ['receipt', 'Check the Stellar receipt'],
  ['originals', 'Unlock and verify originals'],
  ['signature', 'Sign and verify the master'],
] as const

export function DeliveryProgress({ order, step, busy, resume }: {
  order: Saved
  step: DeliveryStep
  busy: boolean
  resume: () => void
}) {
  const current = checks.findIndex(([id]) => id === step)
  return (
    <div className="fc-console license-sheet studio-license">
      <div className="license-delivery">
        <LicenseFace campaign={order.brief.label} client="Stellar Testnet"
          frames={new DataView(order.recipe.buffer, order.recipe.byteOffset).getUint32(2)} recordings={order.ids.length} />
        <ol className="license-steps">
          {checks.map(([id, label], index) => (
            <li key={id} aria-current={current === index ? 'step' : undefined}>
              {index < current ? <IconCheck size={16} /> : <i aria-hidden="true" />}
              {label}
              {index === current && <span>{busy ? 'In progress' : 'Stopped'}</span>}
            </li>
          ))}
        </ol>
        {order.state !== 'failed' && <p>You can resume this order later from Library without paying again.</p>}
        {!busy && order.state !== 'failed' && <button className="fc-btn fc-btn-primary" onClick={resume}>Resume delivery</button>}
      </div>
      <Receipt order={order} />
    </div>
  )
}

export type Prepared = { transfer: Uint8Array; key: Uint8Array; id: string; price: string }

export function TransferFiles({ onChange }: {onChange: (files?: Prepared) => void}) {
  const [error,setError]=useState('')
  const [amount,setAmount]=useState('')
  const transfer=useRef<HTMLInputElement>(null)
  const key=useRef<HTMLInputElement>(null)
  const current=useRef(0)
  async function read(){
    const i=++current.current
    setError('')
    setAmount('')
    onChange()
    const proof=transfer.current?.files?.[0]
    const opening=key.current?.files?.[0]
    if(!proof || !opening)return
    try {
      if(proof.size>32768 || opening.size!==76) throw Error()
      const bytes=new Uint8Array(await proof.arrayBuffer())
      const secret=new Uint8Array(await opening.arrayBuffer())
      const price=confidentialOpening(bytes,secret)?.toString()
      if(!price)throw Error()
      if(current.current!==i)return
      setAmount(formatAssetAmount(price,'XLM'))
      onChange({transfer:bytes,key:secret,id:hex(secret.slice(4,36)),price})
    }catch{if(current.current===i)setError('The proof and view key do not match. Choose both files for this offer.')}
  }
  return <div className="conf-files">
    <p>Both wallets stay public. A zero-knowledge proof protects the amount and balances. Use a new ZK transfer for these registered Testnet accounts.</p>
    <label className="perm-field">OpenZeppelin transfer (.xdr)
      <input ref={transfer} required type="file" accept=".xdr" onChange={()=>void read()}/>
    </label>
    <label className="perm-field">Auditor view key (.spview)
      <input ref={key} required type="file" accept=".spview" onChange={()=>void read()}/>
    </label>
    {error && <p role="alert">{error}</p>}
    {amount && <strong role="status">Commitment matches {amount} XLM</strong>}
    <label className="conf-notice"><input required type="checkbox" key={amount} />I backed up the view key. Anyone with it can read this payout.</label>
  </div>
}
