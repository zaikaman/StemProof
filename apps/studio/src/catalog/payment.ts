import { db } from '../orders/db'
import {
  StrKey,
  marker,
  recoverHash,
  simulate,
  checkFunding,
  lookup,
  paymentSummary,
  type Attempt,
  type PayoutWallet,
  type SignedOrder,
} from '@stemproof/stellar'
import {
  checkRecipe,
  validateOrder,
  orderDigest,
  renderMix,
  editionDigest,
} from '@stemproof/generated/stemproof.js'
import { encodeArrangement } from '../timeline/recipe'
import { randomId, type Arrangement } from '../orders/project'
import { cut, SIX_SECONDS } from '../recut/cut'
import { ReceiptClient, ReceiptError, type ReceiptStatus } from '../receipts/client'
import { trustSnapshot, verifyOrderReceipt, verifyReceipt } from '../receipts/verify'
import {
  OrderMaterializeError,
  assertListed,
  enc,
  hex,
  originals,
  recordOrder,
  recoverOrderWithProof,
  request,
  TESTNET,
  trust,
  type Stem,
} from './api'
import { lockCheckout } from './checkoutIntent'
import { assertPaymentAttempt, submitCheckout, type SubmissionStage } from './submitCheckout'
import { write } from '../export/validate'
import type { Mode } from '../export/eligibility'
import { resolveCheckoutBrief, type Brief } from './brief'
import type { MonoSource } from '../media/import'
export {
  blocked,
  buildCheckoutItems,
  isSelfOwned,
  effectivePriceStroops,
  pricingSummary,
  selectionWarnings,
} from './rules'

type Journal = {
  editionDigest?:string
  masterDigest?:string
  order: SignedOrder
  clientName?: string
  campaignName?: string
  brief: Brief
  mix: Arrangement
  stems: Stem[]
  masters?: MonoSource[]
  digest: string
  txHash: string
  created: number
  account: string
  expires: number
  expired?: boolean
  attempt?: Attempt
  ledger?: number
  submissionStage?: SubmissionStage
  quoteHash?: string
  sequence?: string
  minTime?: string
  feeStroops?: string
  proof?: Uint8Array
  setup: Awaited<ReturnType<typeof trust>>
}
export const orders = db.orders
export type { Journal }
import { blocked, buildCheckoutItems, selectionWarnings } from './rules'

export async function checkout(
  wallet: PayoutWallet,
  stems: Stem[],
  sources: MonoSource[],
  mix: Arrangement,
  client: string,
  campaign: string,
  validFrom: string,
  validUntil: string,
  recuts: boolean,
  importedBrief?: Brief | null | undefined,
) {
  const account = wallet.account,
    editor = hex(StrKey.decodeEd25519PublicKey(account))
  const { networkId, checkout, nativeSac, epoch: profile } = TESTNET
  const violations = [...blocked(stems, mix), ...selectionWarnings(stems, account)]
  if (violations.length) throw Error(violations[0]!)
  const brief = resolveCheckoutBrief({
    imported: importedBrief,
    client,
    campaign,
    validFrom,
    validUntil,
  })
  if (stems.some(s => BigInt(brief.useAt) < BigInt(s.grant.validFrom) || BigInt(brief.useAt) >= BigInt(s.grant.validUntil)))
    throw Error("The client brief's intended use date must fall inside every recording's license window.")
  await assertListed(stems)
  const setup = await trust(TESTNET)
  const recipe = encodeArrangement(mix, 0)
  const flags = stems.map((s) => s.grant.allowedFlags & (recuts ? 127 : 63))
  checkRecipe(
    recipe,
    sources.map((s) => s.frames),
    flags,
  )
  const privateTerms = stems.map((s, i) => ({
    salt: randomId(),
    campaignId: brief.campaignId,
    recipientId: brief.recipientId,
    editor,
    useCode: brief.useCode,
    validFrom,
    validUntil,
    flags: flags[i]!,
    initialRecipe: flags.every((f) => f & 64) ? null : hex(recipe),
    agreement: s.agreement,
  }))
  const items = buildCheckoutItems(stems, flags, privateTerms, account)
  const purchase = { networkId, checkout, nativeSac, orderId: randomId(), payer: account, items }
  const order = { profile, purchase, privateTerms }
  const digest = validateOrder(enc(order), setup.policy)
  const candidate = await simulate(purchase, digest, TESTNET)
  let journal!: Journal
  await submitCheckout({
    profile: TESTNET,
    purchase,
    candidate,
    wallet,
    lockIntent: () => lockCheckout(TESTNET, purchase, candidate, wallet, stems.map((s) => s.id)),
    async reservePending(frozen) {
      journal = {
        expires: frozen.expires,
        quoteHash: frozen.quoteHash,
        sequence: frozen.sequence,
        minTime: frozen.minTime,
        feeStroops: frozen.feeStroops,
        submissionStage: frozen.submissionStage,
        clientName: client.trim(),
        campaignName: campaign.trim(),
        account,
        order,
        brief,
        mix,
        stems,
        digest,
        txHash: frozen.txHash,
        created: Date.now(),
        setup,
      }
      await db.transaction('rw', orders, async () => {
        if (
          await orders
            .where('account')
            .equals(account)
            .filter((row) => !row.attempt && !row.expired && !row.proof)
            .count()
        )
          throw Error('Resume the pending transaction before paying again.')
        await orders.add(journal)
      })
    },
    async markStage(txHash, stage) {
      journal = { ...journal, submissionStage: stage }
      await orders.update(txHash, { submissionStage: stage })
    },
    async cancelUnsigned(txHash) {
      await db.transaction('rw', orders, async () => {
        const row = await orders.get(txHash)
        if (row && (row.submissionStage === 'reserved' || row.submissionStage === 'registered')) {
          await orders.delete(txHash)
        }
      })
      journal = { ...journal, expired: true }
    },
    async recheckPreconditions(currentCandidate) {
      const { ledger } = await checkFunding(purchase, currentCandidate, TESTNET)
      if (ledger + 2 > JSON.parse(new TextDecoder().decode(setup.policy)).lastLedger)
        throw Error('The review policy is close to expiry. Refresh the trusted ledger range before paying.')
      await assertListed(stems)
    },
  })
  return journal
}
export async function recover(
  j: Journal,
  wallet: PayoutWallet,
  signal: AbortSignal,
  show: (j: Journal) => void,
  status: (s: string) => void,
) {
  const { order, txHash, digest, setup } = j
  trustSnapshot(TESTNET, setup)
  assertPaymentAttempt(j, j.attempt)
  const { purchase } = order
  if (order.profile !== TESTNET.epoch || purchase.networkId !== TESTNET.networkId ||
      purchase.checkout !== TESTNET.checkout || purchase.nativeSac !== TESTNET.nativeSac ||
      j.account !== purchase.payer || wallet.account !== purchase.payer ||
      hex(orderDigest(enc(purchase))) !== digest)
    throw Error('Check the paying wallet and order.')
  const collector = new ReceiptClient(location.origin)
  const wait = (delay = 5000) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason)
        return
      }
      const onAbort = () => {
        clearTimeout(id)
        reject(signal.reason)
      }
      const id = setTimeout(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }, delay)
      signal.addEventListener('abort', onAbort, { once: true })
    })
  if (j.expired) {
    status('The transaction expired without settling.')
    return
  }

  let attempt = j.attempt
  let proof = j.proof
  let settledLedger: number | undefined = attempt?.ledger ?? j.ledger
  let catalogRecorded = false
  let collectorJob: ReceiptStatus | null = null
  let collectorBlocked: ReceiptStatus | null = null
  const stemIds = j.stems.map((s) => s.id)

  if (proof) {
    const verified = verifyReceipt(order, txHash, proof, setup.policy, setup.validators, settledLedger)
    settledLedger = verified.ledger
  }

  async function checkCatalog(): Promise<'present' | 'absent' | 'unavailable'> {
    try {
      const recorded: { order_digest: string; order_id: string; tx_hash: string; ledger: number }[] = await request(
        'orders?payer=' + encodeURIComponent(order.purchase.payer),
        undefined,
        'GET',
        '/api/v2/',
      )
      const conflict = recorded.find(
        (r) =>
          (r.tx_hash === txHash || r.order_id === order.purchase.orderId) &&
          !(r.tx_hash === txHash && r.order_id === order.purchase.orderId && r.order_digest === digest && r.ledger > 0),
      )
      if (conflict) {
        throw new OrderMaterializeError('conflict', 'Order conflict: this order or transaction hash belongs to another purchase.')
      }
      const match = recorded.find(
        (r) => r.tx_hash === txHash && r.order_digest === digest && r.order_id === order.purchase.orderId && r.ledger > 0,
      )
      if (match) {
        settledLedger = Number(match.ledger)
        return 'present'
      }
      return 'absent'
    } catch (error) {
      if (error instanceof OrderMaterializeError) throw error
      return 'unavailable'
    }
  }

  async function tryMaterialize(): Promise<boolean> {
    if (catalogRecorded) return true
    try {
      const res = await recordOrder(order.purchase, txHash, stemIds, '/api/v2/')
      catalogRecorded = true
      settledLedger = res.ledger
      return true
    } catch (error) {
      if (error instanceof OrderMaterializeError && (error.kind === 'conflict' || error.kind === 'invalid')) {
        throw error
      }
      if (error instanceof OrderMaterializeError && error.kind === 'unconfirmed' && proof) {
        const res = await recoverOrderWithProof(order.purchase, txHash, stemIds, proof, '/api/v2/')
        catalogRecorded = true
        settledLedger = res.ledger
        return true
      }
      return false
    }
  }

  // Provably unsigned crash recovery.
  if (j.submissionStage === 'reserved' || j.submissionStage === 'registered') {
    const existingJob = await collector.status(order.profile, txHash, signal).catch((error) => {
      if (error instanceof ReceiptError && error.status === 404) return null
      throw error
    })
    const rpc = await lookup(order, txHash, digest, signal)
    assertPaymentAttempt(j, rpc)
    const cat = await checkCatalog()
    const captured =
      existingJob &&
      (existingJob.state === 'waiting_archive' ||
        existingJob.state === 'assembling' ||
        existingJob.state === 'available')
    if (captured || rpc || cat === 'present') {
      await orders.update(txHash, { submissionStage: 'send_started' })
      attempt = rpc ?? attempt
    } else if (
      cat === 'absent' &&
      (!existingJob ||
        existingJob.state === 'pending_rpc' ||
        (existingJob.state === 'blocked' && existingJob.reason === 'unobserved'))
    ) {
      await orders.delete(txHash)
      show({ ...j, expired: true })
      status('Checkout stopped before wallet signing. No payment was sent.')
      return
    }
  }

  let transientFailures = 0
  while (!proof || !catalogRecorded) {
    signal.throwIfAborted()
    if (!catalogRecorded) {
      const cat = await checkCatalog()
      if (cat === 'present') catalogRecorded = true
    }
    if (!attempt && !proof) {
      status('Checking the ledger. Keep this order reference and avoid paying again.')
      attempt = (await lookup(order, txHash, digest, signal)) ?? undefined
      if (attempt) {
        assertPaymentAttempt(j, attempt)
        paymentSummary(order, attempt, digest)
        settledLedger = attempt.ledger ?? settledLedger
        await orders.update(txHash, { attempt, ...(settledLedger !== undefined ? { ledger: settledLedger } : {}) })
        signal.throwIfAborted()
        show({ ...j, attempt, ...(settledLedger !== undefined ? { ledger: settledLedger } : {}) })
        if (attempt.stage !== 'confirmed') throw Error('Transaction failed. No musician payouts settled.')
      }
    } else if (attempt && attempt.stage !== 'confirmed') {
      paymentSummary(order, attempt, digest)
      throw Error('Transaction failed. No musician payouts settled.')
    }
    if (!proof) {
      try {
        collectorJob = await collector.status(order.profile, txHash, signal).catch((error) => {
          if (error instanceof ReceiptError && error.status === 404) {
            return collector.register(order.profile, txHash, signal)
          }
          throw error
        })
        transientFailures = 0
        if (collectorJob.state === 'blocked') {
          collectorBlocked = collectorJob
        } else if (collectorJob.state === 'available') {
          const bundle = await collector.bundle(order.profile, txHash, signal)
          if (!(bundle instanceof Uint8Array)) throw Error('Expected an archive proof.')
          const verified = verifyOrderReceipt(
            order,
            txHash,
            digest,
            bundle,
            setup.policy,
            setup.validators,
            false,
            settledLedger,
          )
          proof = bundle
          settledLedger = verified.ledger
          await orders.update(txHash, { proof, ledger: settledLedger })
        }
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof Error && error.message === 'Expected an archive proof.') throw error
        transientFailures++
        collectorJob = null
      }
    }
    if (!catalogRecorded && (proof || attempt?.stage === 'confirmed')) {
      await tryMaterialize()
    }
    if (proof && catalogRecorded) {
      await orders.update(txHash, {
        proof,
        ...(attempt ? { attempt } : {}),
        ...(settledLedger !== undefined ? { ledger: settledLedger } : {}),
      })
      break
    }
    if (!proof && !attempt && !catalogRecorded && (Date.now() / 1000 >= j.expires || collectorBlocked)) {
      const saved = await marker(order, digest)
      if (saved.state === 'conflict') throw Error('This order ID belongs to another purchase.')
      if (saved.state === 'matching') {
        const recovered = (await recoverHash(order, digest, saved.ledger)) ?? undefined
        if (recovered) {
          if (recovered.txHash !== txHash) {
            throw Error('Payment mismatch detected for this order. Keep transaction hash ' + txHash + ' and do not pay again.')
          }
          assertPaymentAttempt(j, recovered)
          attempt = recovered
          paymentSummary(order, attempt, digest)
          settledLedger = attempt.ledger ?? saved.ledger
          await orders.update(txHash, { attempt, ledger: settledLedger })
          await tryMaterialize()
          if (proof && catalogRecorded) break
          continue
        }
        if (collectorBlocked) {
          throw Error(
            'Payment settled at ledger ' +
              saved.ledger +
              ', but receipt evidence is unavailable. Keep transaction hash ' +
              txHash +
              ' for recovery and do not pay again.',
          )
        }
      }
      if (
        saved.state === 'absent' &&
        saved.closeTime > j.expires &&
        !catalogRecorded &&
        (!collectorJob || collectorJob.state === 'pending_rpc' || collectorJob.reason === 'unobserved') &&
        !(collectorBlocked && collectorBlocked.reason !== 'unobserved')
      ) {
        await orders.update(txHash, { expired: true })
        show({ ...j, expired: true })
        status('The transaction expired without settling.')
        return
      }
    }
    if (!proof && collectorBlocked && !attempt) {
      throw Error('Archive pending review. Reconnect the paying wallet and reopen this order from Purchased library to check again.')
    }
    if (!proof && transientFailures > 5) {
      throw Error('Receipt service unavailable. Keep transaction hash ' + txHash + ' for recovery and do not pay again.')
    }
    if (collectorJob && collectorJob.state !== 'available' && collectorJob.state !== 'blocked') {
      const head = await import('@stemproof/stellar')
        .then((m) => m.verifiedNetworkHead(m.rpcServer(TESTNET), TESTNET))
        .catch(() => null)
      const checkpoint = Math.floor((((attempt?.ledger ?? settledLedger ?? 0) + 1) / 64)) * 64 + 63
      const left = head ? Math.max(0, checkpoint - head.sequence) : 0
      const minutes = Math.max(1, Math.ceil((left * 5) / 60))
      status(
        collectorJob.state === 'pending_rpc'
          ? 'The archive service has not indexed ledger ' + (attempt?.ledger ?? collectorJob.ledger ?? settledLedger ?? 0) + ' yet.'
          : left
            ? left + ' ' + (left === 1 ? 'ledger' : 'ledgers') + ' remaining until archive checkpoint ' + checkpoint +
              ' (about ' + minutes + ' ' + (minutes === 1 ? 'minute' : 'minutes') + ' at 5 seconds per ledger).'
            : collectorJob.state === 'assembling'
              ? 'Archive checkpoint ' + checkpoint + ' reached. Preparing the receipt proof…'
              : 'Waiting for the archive proof for checkpoint ' + checkpoint + '…',
      )
    }
    await wait(Math.max(5000, Math.min(60_000, (collectorJob?.retryAfterSeconds ?? 0) * 1000)))
  }

  const settled = {
    ...j,
    ...(attempt ? { attempt } : {}),
    ...(settledLedger !== undefined ? { ledger: settledLedger } : {}),
    proof,
  }
  signal.throwIfAborted()
  show(settled)
  status('Approve each recording in your wallet to verify the lossless audio.')
  const masters = await originals(j.stems, order.purchase, wallet, signal)
  signal.throwIfAborted()
  const current = { ...settled, masters }
  show(current)
  status('Offline evidence verified')
}
export async function exportEdition(j: Journal, wallet: PayoutWallet, recut: boolean, mode: Mode) {
  if (!j.proof || wallet.account !== j.account) throw Error('Reconnect the paying wallet.')
  const { purchase, privateTerms } = j.order
  if (!j.masters || j.masters.length !== 3 || j.masters.some((s, i) => s.digest !== purchase.items[i]?.source))
    throw Error('Verify all lossless recordings before signing.')
  const arrangement = recut ? cut(j.mix, 0, SIX_SECONDS) : j.mix
  const recipe = encodeArrangement(arrangement, recut ? 1 : 0)
  const pcm = j.masters.map((s) => s.pcm) as [Uint8Array, Uint8Array, Uint8Array]
  const frames = j.masters.map((s) => s.frames)
  checkRecipe(
    recipe,
    frames,
    privateTerms.map((t) => t.flags),
  )
  const mix = renderMix(recipe, ...pcm)
  const masterDigest = JSON.parse(mix.info).hash
  mix.free()
  const edition = {
    transactionHash: j.txHash,
    editor: privateTerms[0]!.editor,
    recipe: hex(recipe),
    masterDigest,
    signature: '00'.repeat(64),
  }
  const manifest = { schema: 'stemproof/manifest/2' as const, purchase, privateTerms, edition }
  edition.signature = await wallet.signApproval('sign edition', hex(editionDigest(enc(manifest))))
  const bytes = new Uint8Array(
    write(
      {
        manifest,
        sources: pcm,
        brief: enc(j.brief),
        policy: j.setup.policy,
        validators: j.setup.validators,
        proof: j.proof,
      },
      mode,
    ),
  )
  const reference=hex(editionDigest(enc(manifest)))
  if(!recut)await orders.update(j.txHash,{editionDigest:reference,masterDigest})
  return { bytes, digest: masterDigest,reference }
}

export async function sign(j: Journal, wallet: PayoutWallet, recut: boolean) {
  return (await exportEdition(j, wallet, recut, 'private')).bytes
}
