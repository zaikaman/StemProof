import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  Dialog,
  Fingerprint,
  GridTick,
  IconExternalLink,
  IconFile,
  IconX,
  Instrument,
  SleevePrint,
  Spinner,
  StatusBadge,
  formatUtcSeconds,
} from '@stemproof/ui'
import { checkRecipe, validateOrder } from '@stemproof/generated/stemproof.js'
import {
  CheckoutError,
  checkFunding,
  checkNetwork,
  connectWallet,
  resolveProfile,
  rpcServer,
  simulate,
  testnetTxUrl,
  type Candidate,
  type Policy,
  type SignedOrder,
  type Wallet,
} from '@stemproof/stellar'
import { useWallet } from '../wallet/WalletContext'
import { isLiveSite } from '../webOrigin'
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

type Review = Omit<Props, 'client'> & { candidate: Candidate; availableStroops: string }

export function signedOrder({ profile, purchase, privateTerms }: SignedOrder): SignedOrder {
  return { profile, purchase, privateTerms }
}

// A wallet response may outlive the form, the current policy, or a new
// decision in another tab. The journal separately checks the durable claim.
export function reviewCurrent(review: Review, order: OrderRecord, policy: Policy, time: number) {
  const { candidate } = review
  return (
    candidate.digest === order.digest &&
    candidate.profile === order.profile &&
    Number(candidate.minTime) <= time &&
    time < Number(candidate.maxTime) &&
    JSON.stringify(review.order) === JSON.stringify(order) &&
    JSON.stringify(review.policy) === JSON.stringify(policy)
  )
}

function date(value: string) {
  return `${formatUtcSeconds(value)} (${value})`
}

const rights = ['listening distribution', 'source handoff', 'trim', 'offset', 'gain', 'mute', 'recut']

export function OrderDetails({
  order,
  policy,
  candidate,
  balance = candidate?.availableStroops,
}: Omit<Props, 'client'> & { candidate: Candidate | null; balance?: string | undefined }) {
  const { purchase, privateTerms } = order
  const total = totalStroops(purchase.items.map((item) => item.price))
  const first = privateTerms[0]!
  const [termsSlot, setTermsSlot] = useState<number | null>(null)
  const editor = policy.signers.find((s) => s.role === 'editor' && s.publicKey === first.editor)

  return (
    <div className="invoice-stack break-words">
      <div className="fc-band fc-band-tight">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <strong>Stellar Testnet · {order.profile}</strong>
          <span className="sp-mono text-sm">{formatXlm(total)} XLM</span>
        </div>
        <div className="invoice-meta-grid mt-3">
          <div>
            <span className="sp-field-hint">Order</span>
            <Fingerprint label="Order ID" value={purchase.orderId} />
          </div>
          <div>
            <span className="sp-field-hint">Checkout</span>
            <Fingerprint label="Checkout contract" value={purchase.checkout} />
          </div>
          <div>
            <span className="sp-field-hint">Payer</span>
            <Fingerprint label="Payer account" value={purchase.payer} />
          </div>
          <div>
            <span className="sp-field-hint">Campaign</span>
            <Fingerprint label="Campaign ID" value={first.campaignId} />
          </div>
          <div>
            <span className="sp-field-hint">Recipient</span>
            <Fingerprint label="Recipient ID" value={first.recipientId} />
          </div>
          <div>
            <span className="sp-field-hint">Editor</span>
            <span className="flex items-center gap-1.5 flex-wrap">
              {editor?.displayLabel && <span>{editor.displayLabel}</span>}
              <Fingerprint label="Editor key" value={first.editor} />
            </span>
          </div>
        </div>
      </div>

      <div className="fc-band fc-band-tight">
        <Arrangement recipe={first.initialRecipe} />
      </div>

      <div className="fc-band fc-band-tight">
        <div className="overflow-x-auto">
          <table className="sp-table invoice-payouts-table">
            <thead>
              <tr>
                <th>Part &amp; musician</th>
                <th>Recording &amp; keys</th>
                <th>Window &amp; rights</th>
                <th className="col-num">Payout</th>
                <th>Terms</th>
              </tr>
            </thead>
            <tbody>
              {purchase.items.map((item, i) => {
                const terms = privateTerms[i]!
                const musician = policy.signers.find(
                  (s) => s.role === 'musician' && s.publicKey === item.musician && s.payout === item.payee,
                )
                const permitted = rights.filter((_, bit) => terms.flags & (1 << bit)).join(', ') || 'None'
                return (
                  <tr key={item.slot}>
                    <td>
                      <div className="flex items-center gap-2">
                        <Instrument index={i} />
                        <div>
                          <strong className="capitalize">{parts[i]}</strong>
                          <div className="sp-field-hint">
                            {musician?.displayLabel ?? 'Unrecognized musician or payout'}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {candidate?.fresh[i] && (
                          <StatusBadge tone="info">Eligible for account creation at simulation</StatusBadge>
                        )}
                        {Boolean(terms.flags & 128) && <StatusBadge tone="warn">Human review required</StatusBadge>}
                      </div>
                    </td>
                    <td>
                      <div className="invoice-id-cell">
                        <span className="sp-field-hint">Rec</span>
                        <code className="sp-mono sp-trunc-id" title={item.source}>
                          {item.source}
                        </code>
                      </div>
                      <div className="invoice-id-cell">
                        <span className="sp-field-hint">Key</span>
                        <code className="sp-mono sp-trunc-id" title={item.musician}>
                          {item.musician}
                        </code>
                      </div>
                      <div className="invoice-id-cell">
                        <span className="sp-field-hint">To</span>
                        <code className="sp-mono sp-trunc-id" title={item.payee}>
                          {item.payee}
                        </code>
                      </div>
                    </td>
                    <td>
                      <div className="sp-field-hint">Accept before {date(item.acceptBefore)}</div>
                      <div className="sp-field-hint">
                        Use {date(terms.validFrom)} – {date(terms.validUntil)}
                      </div>
                      <div className="sp-field-hint">{permitted}</div>
                    </td>
                    <td className="sp-mono col-num">
                      <strong>{formatXlm(item.price)} XLM</strong>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => setTermsSlot(i)}
                      >
                        <IconFile size={13} />
                        View signed terms
                      </button>
                      <span className="sr-only">{terms.agreement}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {termsSlot !== null && purchase.items[termsSlot] && privateTerms[termsSlot] && (
        <Dialog.Root open onOpenChange={(open) => !open && setTermsSlot(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector inspector-wide" aria-label="Signed terms">
              <div className="sp-modal-head">
                <div>
                  <Dialog.Title className="capitalize">
                    {parts[termsSlot]} ·{' '}
                    {policy.signers.find(
                      (s) =>
                        s.role === 'musician' &&
                        s.publicKey === purchase.items[termsSlot]!.musician &&
                        s.payout === purchase.items[termsSlot]!.payee,
                    )?.displayLabel ?? 'Unrecognized musician or payout'}
                  </Dialog.Title>
                  <Dialog.Description>
                    {formatXlm(purchase.items[termsSlot]!.price)} XLM · Accept before{' '}
                    {date(purchase.items[termsSlot]!.acceptBefore)}
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                    <IconX size={15} />
                  </button>
                </Dialog.Close>
              </div>
              <dl className="kv-grid mt-4">
                <dt>Recording</dt>
                <dd>
                  <Fingerprint label="Recording" value={purchase.items[termsSlot]!.source} />
                </dd>
                <dt>Signing key</dt>
                <dd>
                  <Fingerprint label="Signing key" value={purchase.items[termsSlot]!.musician} />
                </dd>
                <dt>Destination</dt>
                <dd>
                  <Fingerprint label="Destination" value={purchase.items[termsSlot]!.payee} />
                </dd>
                <dt>Use period</dt>
                <dd>
                  Use from {date(privateTerms[termsSlot]!.validFrom)} until{' '}
                  {date(privateTerms[termsSlot]!.validUntil)} (exclusive)
                </dd>
                <dt>Permitted actions</dt>
                <dd>
                  {rights.filter((_, bit) => privateTerms[termsSlot]!.flags & (1 << bit)).join(', ') || 'None'}
                </dd>
              </dl>
              <pre className="agreement-pre mt-4 whitespace-pre-wrap break-words">
                {privateTerms[termsSlot]!.agreement}
              </pre>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      <div className="fc-band fc-band-tight invoice-totals">
        <div className="total-row">
          <strong>Three payouts</strong>
          <strong className="sp-mono">{formatXlm(total)} XLM</strong>
        </div>
        {candidate && (
          <>
            <div className="total-row">
              <span>Spendable balance at review</span>
              <span className="sp-mono">{balance ? formatXlm(balance) + ' XLM' : 'Recheck balance'}</span>
            </div>
            <div className="total-row">
              <span>Network fee limit</span>
              <span className="sp-mono">{formatXlm(candidate.feeStroops)} XLM</span>
            </div>
            <div className="total-row total-grand">
              <strong>Maximum total including fee</strong>
              <strong className="sp-mono">{formatXlm(total + BigInt(candidate.feeStroops))} XLM</strong>
            </div>
            <p className="sp-field-hint mt-2 flex flex-wrap items-center gap-2">
              <span>
                Transaction <code className="sp-mono">{candidate.txHash}</code> · Valid until{' '}
                {date(candidate.maxTime)}
              </span>
              {import.meta.env.STEMPROOF_SITE && (
                <a
                  className="sp-explorer-link"
                  href={testnetTxUrl(candidate.txHash)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Stellar Expert <IconExternalLink size={12} />
                </a>
              )}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function SourceAttachment({ digest, index }: { digest: string; index: number }) {
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void loadSource(digest).catch(() => {
      if (active) setMissing(true)
    })
    return () => {
      active = false
    }
  }, [digest])
  if (!missing) return null
  return (
    <div className="fc-band fc-band-tight">
      <label className="trust-console-row">
        <div className="trust-file-meta">
          <strong>Reattach {parts[index]} WAV</strong>
          <span>Select the original mono WAV</span>
        </div>
        <input
          type="file"
          accept=".wav"
          className="sr-only-file"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file)
              void storeSource(file, digest).then(
                () => setMissing(false),
                () => setError('Choose the original WAV matching the signed recording fingerprint.'),
              )
          }}
        />
        <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
          Browse
        </span>
      </label>
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-2">
          {error}
        </p>
      )}
    </div>
  )
}

async function validate(order: SignedOrder, digest: string, policy: Policy) {
  const profile = resolveProfile(order.profile)
  if (
    profile.deploymentWasmHash !== policy.deploymentWasmHash ||
    profile.protocol !== policy.protocol ||
    profile.epoch !== policy.epoch ||
    profile.networkPassphrase !== policy.networkPassphrase ||
    profile.checkout !== policy.checkout ||
    profile.nativeSac !== policy.nativeSac
  )
    throw Error('Select the policy for this testnet deployment.')
  const sources = await Promise.all(order.purchase.items.map((item) => loadSource(item.source)))
  try {
    if (validateOrder(bytes(signedOrder(order)), bytes(policy)) !== digest) throw Error()
    const recipe = order.privateTerms[0]!.initialRecipe
    if (recipe)
      checkRecipe(
        unhex(recipe, 57),
        Uint32Array.from(sources, (s) => s.frames),
        Uint32Array.from(order.privateTerms, (terms) => terms.flags),
      )
  } catch {
    throw Error('Check the consent signatures, agreement, roster and arrangement before payment.')
  }
  if (order.purchase.items.some((item) => BigInt(item.acceptBefore) <= BigInt(now()))) {
    throw Error('Acceptance deadline expired. Obtain new quotes and consents.')
  }
  const ledger = await checkNetwork(rpcServer(profile), profile)
  if (ledger < policy.firstLedger || ledger > policy.lastLedger) {
    throw Error('The current ledger falls outside this policy. Obtain an independently reviewed policy.')
  }
  return profile
}

export function CheckoutReview({ order, policy, client }: Props) {
  const [review, setReview] = useState<Review | null>(null)
  const [attempts, setAttempts] = useState<StoredAttempt[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const operation = useRef(0)
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const connection = useRef<Wallet | null>(null)
  const globalWallet = useWallet()
  const activeWallet =
    wallet ?? (globalWallet.wallet?.account === order.purchase.payer ? globalWallet.wallet : null)
  const { key, status } = order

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
    if (!reviewCurrent(review, order, policy, now())) {
      setReview(null)
      return
    }
    const timeout = setTimeout(
      () => {
        setReview(null)
        setMessage('Transaction window expired. Check the order again.')
      },
      Math.max(0, Number(review.candidate.maxTime) * 1000 - Date.now()),
    )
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
    try {
      await action(guard)
    } catch (error) {
      if (id === operation.current) {
        setReview(null)
        if (
          isLiveSite() &&
          error instanceof CheckoutError &&
          error.code === 'WalletChanged' &&
          error.details?.network &&
          !error.details.network.isTestnet
        ) {
          globalWallet.openModal({
            autoClose: true,
            networkGuide: {
              walletId: 'varial',
              walletName: 'Freighter / Varial',
              network: error.details.network,
            },
          })
          setMessage('Switch your wallet to Stellar Testnet to continue.')
        } else {
          setMessage(
            error instanceof Error ? error.message : 'Unable to check payment. Recheck the original order.',
          )
        }
      }
    } finally {
      if (id === operation.current) setBusy(false)
    }
  }

  async function prepare(guard: () => void) {
    setReview(null)
    let candidate: Candidate
    if (status === 'failed') {
      candidate = await retry(key, async (saved) => {
        await validate(saved, order.digest, policy)
      })
    } else {
      const profile = await validate(order, order.digest, policy)
      const current = await check()
      if (current.status !== 'approval' || current.digest !== order.digest) return
      candidate = await simulate(order.purchase, order.digest, profile)
    }
    const current = await readOrder(key)
    guard()
    if (current.status !== 'approval' || current.digest !== candidate.digest) {
      throw Error('Order changed. Review again.')
    }
    if (!candidate.availableStroops) throw Error('Check the payer balance again.')
    setReview({ candidate, order: current, policy, availableStroops: candidate.availableStroops })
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
    const deployment = await validate(order, order.digest, policy)
    await checkFunding(order.purchase, checked.candidate, deployment)
    const current = await readOrder(key)
    guard()
    if (!reviewCurrent(checked, current, policy, now())) throw Error('Review expired or changed.')
    let token: string
    if (current.status === 'registered') {
      const row = await check()
      guard()
      if (
        row.status !== 'registered' ||
        row.txHash !== checked.candidate.txHash ||
        JSON.stringify(row.candidate) !== JSON.stringify(checked.candidate)
      )
        throw Error('Registration changed. Check payment again.')
      token = await resume(key)
    } else {
      const signer = activeWallet
      if (!signer || (wallet && wallet !== connection.current)) throw Error('Reconnect the payer wallet.')
      token = await approve(key, checked.candidate, signer)
    }
    await submit(key, token, async (profile, hash) => {
      guard()
      const ack = await client.register(profile, hash)
      if (ack.state === 'pending_rpc') {
        const deployment = resolveProfile(profile)
        const { ledger } = await checkFunding(order.purchase, checked.candidate, deployment)
        if (ledger < policy.firstLedger || ledger > policy.lastLedger) {
          throw Error('This policy no longer covers the current ledger.')
        }
      }
      guard()
      return ack
    }, undefined, guard)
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
      const profile = await validate(row, row.digest, policy)
      const { availableStroops } = await checkFunding(row.purchase, row.candidate, profile)
      guard()
      setReview({ order: row, candidate: row.candidate, policy, availableStroops })
    }
  }

  return (
    <section aria-label="Checkout review">
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className="project-identity session-banner">
          <SleevePrint id={order.purchase.orderId} />
          <div>
            <h2>Review checkout</h2>
            <p className="section-lead">
              Stellar testnet uses test funds. Confirm each payout and the separate network fee before signing.
              If confirmation stops, reopen this same order to check it.
            </p>
          </div>
        </div>
      </div>

      <PaymentStatus order={order} attempts={attempts} />
      {(checked || canPrepare) && (
        <OrderDetails order={order} policy={policy} candidate={checked?.candidate ?? null} balance={checked?.availableStroops} />
      )}

      <div className="fc-band fc-band-tight">
        <div className="flex flex-wrap gap-2 items-center">
          {canPrepare && (
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              disabled={busy}
              onClick={() => void run(prepare)}
            >
              {status === 'failed' ? 'Simulate unchanged retry' : 'Simulate checkout'}
            </button>
          )}
          {checked && status === 'approval' && !activeWallet && (
            <>
              <button
                type="button"
                className="fc-btn fc-btn-primary"
                disabled={busy}
                onClick={() => void run(connect)}
              >
                Connect payer wallet
              </button>
              {isLiveSite() && (
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary"
                  disabled={busy}
                  onClick={() => globalWallet.openModal({ autoClose: true })}
                >
                  Choose Stellar wallet
                </button>
              )}
            </>
          )}
          {checked && status === 'approval' && activeWallet && (
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              disabled={busy}
              onClick={() => void run(send)}
            >
              Approve payment in wallet
            </button>
          )}
          {checked && status === 'registered' && (
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              disabled={busy}
              onClick={() => void run(send)}
            >
              Resume signed payment
            </button>
          )}
          {status === 'signed_unsent' && (
            <button
              type="button"
              className="fc-btn fc-btn-primary"
              disabled={busy}
              onClick={() => void run(registrationOnly)}
            >
              Retry registration only
            </button>
          )}
          {(unsent || ['awaiting_wallet', 'pending', 'reconciling'].includes(status)) && (
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              disabled={busy}
              onClick={() => void run(checkPayment)}
            >
              Recheck payment
            </button>
          )}
          {activeWallet && (
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  connection.current = null
                  setWallet(null)
                  setReview(null)
                  if (wallet) await wallet.disconnect()
                  else await globalWallet.disconnect()
                })
              }
            >
              Disconnect wallet
            </button>
          )}
          <button
            type="button"
            className="fc-btn fc-btn-ghost"
            onClick={() => savePrivate('signed-order-' + order.purchase.orderId, signedOrder(order))}
          >
            Download signed order
          </button>
        </div>
        <p className="sp-field-hint mt-2">Keep the signed order private.</p>
        {busy && (
          <p role="status" className="sp-alert sp-alert-info sp-alert-loading mt-2">
            <Spinner size={14} />
            <span>Checking payment…</span>
          </p>
        )}
        {message && (
          <p role="alert" className="sp-alert sp-alert-fail mt-2">
            {message}
          </p>
        )}
      </div>

      {order.purchase.items.map((item) => (
        <SourceAttachment key={item.source} digest={item.source} index={item.slot} />
      ))}

      {!checked && !canPrepare && <OrderDetails order={order} policy={policy} candidate={null} />}
    </section>
  )
}
