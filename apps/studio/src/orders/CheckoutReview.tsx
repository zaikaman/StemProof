import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { checkRecipe, validateOrder } from '@stemproof/generated/stemproof.js'
import {
  checkNetwork, connectWallet, resolveProfile, rpcServer, simulate,
  type Candidate, type Policy, type SignedOrder, type Wallet,
} from '@stemproof/stellar'
import { loadSource, storeSource } from '../media/sourceStore'
import { Arrangement } from '../offers/MusicianReview'
import { bytes, now, parts, savePrivate, unhex } from '../offers/wire'
import type { ReceiptClient } from '../receipts/client'
import { approve } from './approve'
import type { OrderRecord, StoredAttempt } from './db'
import { getAttempts, readOrder } from './journal'
import { resume } from './lock'
import { formatXlm, totalStroops } from './money'
import { readRegistration } from './OrderHistory'
import { PaymentStatus } from './PaymentStatus'
import { reconcile } from './reconcile'
import { retry } from './retry'
import { submit } from './submit'

interface Props {
  order: OrderRecord
  policy: Policy
  client: ReceiptClient
}

type Review = Omit<Props, 'client'> & { candidate: Candidate }

export function signedOrder({ profile, purchase, privateTerms }: SignedOrder): SignedOrder {
  return { profile, purchase, privateTerms }
}

// A wallet response may outlive the form, the current policy, or a new
// decision in another tab. The journal separately checks the durable claim.
export function reviewCurrent(review: Review, order: OrderRecord, policy: Policy, time: number) {
  const {candidate} = review
  return candidate.digest === order.digest && candidate.profile === order.profile &&
    Number(candidate.minTime) <= time && time < Number(candidate.maxTime) &&
    JSON.stringify(review.order) === JSON.stringify(order) &&
    JSON.stringify(review.policy) === JSON.stringify(policy)
}

function date(value: string) {
  const ms = Number(value) * 1000
  return ms <= 8.64e15 ? new Date(ms).toISOString() + ' (' + value + ')' : value + ' Unix seconds'
}

const rights = ['listening distribution', 'source handoff', 'trim', 'offset', 'gain', 'mute', 'recut']

export function OrderDetails({ order, policy, candidate }: Omit<Props, 'client'> & {candidate: Candidate | null}) {
  const {purchase, privateTerms} = order
  const total = totalStroops(purchase.items.map(item => item.price))
  const first = privateTerms[0]!
  return <div className="break-words">
    <p>Stellar Testnet · {order.profile}</p>
    <p>Order <code>{purchase.orderId}</code></p>
    <p>Checkout <code>{purchase.checkout}</code></p>
    <p>Payer <code>{purchase.payer}</code></p>
    <p>Advertising campaign <code>{first.campaignId}</code></p>
    <p>Recipient <code>{first.recipientId}</code></p>
    <p>Editor {policy.signers.find(s => s.role === 'editor' && s.publicKey === first.editor)?.displayLabel} <code>{first.editor}</code></p>
    <Arrangement recipe={first.initialRecipe} />
    {purchase.items.map((item, i) => {
      const terms = privateTerms[i]!
      const musician = policy.signers.find(s => s.role === 'musician' && s.publicKey === item.musician && s.payout === item.payee)
      return <article key={item.slot}>
        <h3>{parts[i]} · {musician?.displayLabel ?? 'Unrecognized musician or payout'} · {formatXlm(item.price)} XLM</h3>
        <p>Recording <code>{item.source}</code></p>
        <p>Signing key <code>{item.musician}</code></p>
        <p>Destination <code>{item.payee}</code></p>
        {candidate?.fresh[i] && <p>Eligible for account creation at simulation.</p>}
        <p>Accept before {date(item.acceptBefore)}</p>
        <p>Use from {date(terms.validFrom)} until {date(terms.validUntil)} (exclusive)</p>
        <p>Permitted actions · {rights.filter((_, bit) => terms.flags & (1 << bit)).join(', ') || 'None'}</p>
        {Boolean(terms.flags & 128) && <p>Human review required.</p>}
        <h4>Signed agreement</h4>
        <pre className="whitespace-pre-wrap break-words">{terms.agreement}</pre>
      </article>
    })}
    <p><strong>Three payouts · {formatXlm(total)} XLM</strong></p>
    {candidate && <>
      <p>Estimated network fee · {formatXlm(candidate.feeStroops)} XLM</p>
      <p>Estimated total including fee · {formatXlm(total + BigInt(candidate.feeStroops))} XLM</p>
      <p>Transaction <code>{candidate.txHash}</code> · Valid until {date(candidate.maxTime)}</p>
    </>}
  </div>
}

function SourceAttachment({ digest, index }: { digest: string, index: number }) {
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void loadSource(digest).catch(() => { if (active) setMissing(true) })
    return () => { active = false }
  }, [digest])
  if (!missing) return null
  return <label>Reattach {parts[index]} WAV
    <input type="file" accept=".wav" onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void storeSource(file, digest).then(() => setMissing(false),
        () => setError('Choose the original WAV matching the signed recording fingerprint.'))
    }} />
    {error && <span role="alert">{error}</span>}
  </label>
}

async function validate(order: SignedOrder, digest: string, policy: Policy) {
  const profile = resolveProfile(order.profile)
  if (profile.deploymentWasmHash !== policy.deploymentWasmHash ||
      profile.protocol !== policy.protocol || profile.epoch !== policy.epoch ||
      profile.networkPassphrase !== policy.networkPassphrase || profile.checkout !== policy.checkout ||
      profile.nativeSac !== policy.nativeSac) throw Error('Select the policy for this testnet deployment.')
  const sources = await Promise.all(order.purchase.items.map(item => loadSource(item.source)))
  try {
    if (validateOrder(bytes(signedOrder(order)), bytes(policy)) !== digest) throw Error()
    const recipe = order.privateTerms[0]!.initialRecipe
    if (recipe) checkRecipe(unhex(recipe, 57), Uint32Array.from(sources, s => s.frames),
      Uint32Array.from(order.privateTerms, terms => terms.flags))
  } catch {
    throw Error('Check the consent signatures, agreement, roster and arrangement before payment.')
  }
  if (order.purchase.items.some(item => BigInt(item.acceptBefore) <= BigInt(now())))
    throw Error('Acceptance deadline expired. Obtain new quotes and consents.')
  const ledger = await checkNetwork(rpcServer(profile), profile)
  if (ledger < policy.firstLedger || ledger > policy.lastLedger)
    throw Error('The current ledger falls outside this policy. Obtain an independently reviewed policy.')
  return profile
}

export function CheckoutReview({order, policy, client}: Props) {
  const [review, setReview] = useState<Review | null>(null)
  const [attempts, setAttempts] = useState<StoredAttempt[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const operation = useRef(0)
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const connection = useRef<Wallet | null>(null)
  const {key, status} = order

  useEffect(() => {
    setBusy(false)
    setWallet(null)
    setReview(null)
    const subscription = liveQuery(() => getAttempts(key)).subscribe({
      next: setAttempts,
      error: () => setMessage('Cannot read saved transactions. Check browser storage.'),
    })
    return () => {
      ++operation.current
      subscription.unsubscribe()
      void connection.current?.disconnect().catch(() => {})
      connection.current = null
    }
  }, [key, policy, client])

  useEffect(() => {
    if (!review) return
    // A completed reconciliation can reach this component before the Dexie
    // subscription emits the same revision. Keep actions disabled until then.
    if (order.revision < review.order.revision) return
    if (!reviewCurrent(review, order, policy, now())) { setReview(null); return }
    const timeout = setTimeout(() => {
      setReview(null)
      setMessage('Transaction window expired. Check the order again.')
    }, Math.max(0, Number(review.candidate.maxTime) * 1000 - Date.now()))
    return () => clearTimeout(timeout)
  }, [review, order, policy])

  const checked = review && reviewCurrent(review, order, policy, now()) ? review : null
  const canPrepare = status === 'approval' || status === 'failed'
  const unsent = status === 'signed_unsent' || status === 'registered'
  const check = () => reconcile(key, readRegistration(client))

  async function run(action: (guard: () => void) => Promise<void>) {
    if (busy) return
    const id = ++operation.current
    function guard() {
      if (id !== operation.current) throw Error('Payment review has changed.')
    }
    setBusy(true)
    setMessage('')
    try { await action(guard) }
    catch (error) {
      if (id === operation.current) {
        setReview(null)
        setMessage(error instanceof Error ? error.message : 'Unable to check payment. Recheck the original order.')
      }
    } finally { if (id === operation.current) setBusy(false) }
  }

  async function prepare(guard: () => void) {
    setReview(null)
    let candidate: Candidate
    if (status === 'failed') {
      candidate = await retry(key, async saved => { await validate(saved, order.digest, policy) })
    } else {
      const profile = await validate(order, order.digest, policy)
      const current = await check()
      if (current.status !== 'approval' || current.digest !== order.digest) return
      candidate = await simulate(order.purchase, order.digest, profile)
    }
    const current = await readOrder(key)
    guard()
    if (current.status !== 'approval' || current.digest !== candidate.digest) throw Error('Order changed. Review again.')
    setReview({candidate, order:current, policy})
  }

  async function connect(guard: () => void) {
    const next = await connectWallet(() => {
      connection.current = null
      setWallet(null)
      setReview(null)
      setBusy(false)
      ++operation.current
      setMessage('Wallet changed. Reconnect and review again.')
    })
    try {
      guard()
      if (next.account !== order.purchase.payer) throw Error('Connect the wallet for the displayed payer.')
      connection.current = next
      setWallet(next)
    } catch (error) {
      await next.disconnect()
      throw error
    }
  }

  async function send(guard: () => void) {
    if (!checked) return
    await validate(order, order.digest, policy)
    const current = await readOrder(key)
    guard()
    if (!reviewCurrent(checked, current, policy, now())) throw Error('Review expired or changed.')
    let token: string
    if (current.status === 'registered') {
      const row = await check()
      guard()
      if (row.status !== 'registered' || row.txHash !== checked.candidate.txHash ||
          JSON.stringify(row.candidate) !== JSON.stringify(checked.candidate))
        throw Error('Registration changed. Check payment again.')
      token = await resume(key)
    } else {
      if (!wallet || wallet !== connection.current) throw Error('Reconnect the payer wallet.')
      token = await approve(key, checked.candidate, wallet)
    }
    await submit(key, token, async (profile, hash) => {
      guard()
      const ack = await client.register(profile, hash)
      if (ack.state === 'pending_rpc') {
        const deployment = resolveProfile(profile)
        const ledger = await checkNetwork(rpcServer(deployment), deployment)
        if (ledger < policy.firstLedger || ledger > policy.lastLedger)
          throw Error('This policy no longer covers the current ledger.')
      }
      guard()
      return ack
    })
    await check()
  }

  async function registrationOnly(guard: () => void) {
    const row = await check()
    guard()
    if (row.status === 'signed_unsent' && row.txHash) {
      await client.register(row.profile, row.txHash)
      await check()
    }
  }

  async function checkPayment(guard: () => void) {
    const row = await check()
    guard()
    if (row.status === 'registered' && row.candidate) {
      await validate(row, row.digest, policy)
      guard()
      setReview({order:row, candidate:row.candidate, policy})
    }
  }

  return <section aria-label="Checkout review">
    <h2>Review checkout</h2>
    <PaymentStatus order={order} attempts={attempts} />
    <OrderDetails order={order} policy={policy} candidate={checked?.candidate ?? null} />
    {order.purchase.items.map(item => <SourceAttachment key={item.source} digest={item.source} index={item.slot} />)}
    <p>Keep the signed order private. It includes the original agreements.</p>
    <button type="button" onClick={() => savePrivate('signed-order-' + order.purchase.orderId, signedOrder(order))}>
      Download signed order
    </button>
    {canPrepare && <button type="button" disabled={busy} onClick={() => void run(prepare)}>
      {status === 'failed' ? 'Simulate unchanged retry' : 'Simulate checkout'}
    </button>}
    {checked && status === 'approval' && !wallet &&
      <button type="button" disabled={busy} onClick={() => void run(connect)}>Connect payer wallet</button>}
    {wallet && <button type="button" disabled={busy} onClick={() => void run(async () => {
      connection.current = null
      setWallet(null)
      setReview(null)
      await wallet.disconnect()
    })}>Disconnect wallet</button>}
    {checked && status === 'approval' && wallet &&
      <button type="button" disabled={busy} onClick={() => void run(send)}>Approve payment in wallet</button>}
    {status === 'signed_unsent' &&
      <button type="button" disabled={busy} onClick={() => void run(registrationOnly)}>Retry registration only</button>}
    {(unsent || ['awaiting_wallet','pending','reconciling'].includes(status)) &&
      <button type="button" disabled={busy} onClick={() => void run(checkPayment)}>Recheck payment</button>}
    {checked && status === 'registered' &&
      <button type="button" disabled={busy} onClick={() => void run(send)}>Resume signed payment</button>}
    {busy && <p role="status">Checking payment…</p>}
    {message && <p role="alert">{message}</p>}
  </section>
}
