import { db } from '../orders/db'
import {
  StrKey,
  marker,
  recoverHash,
  simulate,
  checkFunding,
  inspect,
  broadcast,
  lookup,
  paymentSummary,
  type Attempt,
  type PayoutWallet,
  type SignedOrder,
} from '@stemproof/stellar'
import {
  checkRecipe,
  validateOrder,
  renderMix,
  editionDigest,
  DeliveryContext,
} from '@stemproof/generated/stemproof.js'
import { encodeArrangement } from '../timeline/recipe'
import { randomId, type Arrangement } from '../orders/project'
import { cut, SIX_SECONDS } from '../recut/cut'
import { ReceiptClient } from '../receipts/client'
import { verifyReceipt } from '../receipts/verify'
import { assertListed, enc, hex, originals, record, TESTNET, trust, type Stem } from './api'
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
  const setup = await trust()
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
  const signed = await wallet.sign(candidate.envelopeXdr, { purchase, candidate })
  const { txHash } = inspect(purchase, signed, TESTNET, true, candidate)
  const { ledger } = await checkFunding(purchase, candidate, TESTNET)
  if (ledger + 2 > JSON.parse(new TextDecoder().decode(setup.policy)).lastLedger)
    throw Error('The review policy is close to expiry. Refresh the trusted ledger range before paying.')
  await assertListed(stems)
  const journal = {
    expires: Number(candidate.maxTime),
    clientName: client.trim(),
    campaignName: campaign.trim(),
    account,
    order,
    brief,
    mix,
    stems,
    digest,
    txHash,
    created: Date.now(),
    setup,
  }
  await db.transaction('rw', orders, async () => {
    if (
      await orders
        .where('account')
        .equals(account)
        .filter((row) => !row.attempt && !row.expired)
        .count()
    )
      throw Error('Resume the pending transaction before paying again.')
    await orders.add(journal)
  })
  // Once journaled, an ambiguous send can only be reconciled by hash.
  try {
    await broadcast(TESTNET, signed)
  } catch {
    /* lookup handles inconclusive responses */
  }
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
  while (!attempt) {
    signal.throwIfAborted()
    status('Checking the ledger. Keep this order reference and avoid paying again.')
    attempt = (await lookup(order, txHash, digest, signal)) ?? undefined
    if (!attempt && Date.now() / 1000 >= j.expires) {
      const saved = await marker(order, digest)
      if (saved.state === 'conflict') throw Error('This order ID belongs to another purchase.')
      if (saved.state === 'matching') attempt = (await recoverHash(order, digest, saved.ledger)) ?? undefined
      if (saved.state === 'absent' && saved.closeTime > j.expires) {
        await orders.update(txHash, { expired: true })
        show({ ...j, expired: true })
        status('The transaction expired without settling.')
        return
      }
    }
    if (!attempt) await wait()
  }
  const settled = { ...j, attempt }
  paymentSummary(order, attempt, digest)
  await orders.update(txHash, { attempt })
  signal.throwIfAborted()
  show(settled)
  if (attempt.stage !== 'confirmed') throw Error('Transaction failed. No musician payouts settled.')
  status('Confirming access to the purchased recordings…')
  await record(order.purchase, txHash, j.stems.map(s => s.id))
  signal.throwIfAborted()
  status('Approve each recording in your wallet to verify the lossless audio.')
  const masters = await originals(j.stems, order.purchase, wallet, signal)
  signal.throwIfAborted()
  const current = { ...settled, masters }
  if (j.proof) {
    verifyReceipt(order, txHash, j.proof, setup.policy, setup.validators, attempt.ledger)
    show(current)
    status('Offline evidence verified')
    return
  }
  show(current)
  status('Registering the archive request…')
  let job = await collector.register(order.profile, txHash, signal)
  while (true) {
    signal.throwIfAborted()
    if (job instanceof Uint8Array) throw Error('Unexpected collector response.')
    if (job.state === 'blocked') throw Error('Archive pending review. Reconnect the paying wallet and reopen this order from Purchased library to check again.')
    if (job.state === 'available') break
    const head = await import('@stemproof/stellar')
      .then((m) => m.rpcServer(TESTNET).getLatestLedger())
      .catch(() => null)
    const checkpoint = Math.floor(((attempt.ledger ?? 0) + 1) / 64) * 64 + 63
    const left = head ? Math.max(0, checkpoint - head.sequence) : 0
    const minutes = Math.max(1, Math.ceil((left * 5) / 60))
    status(
      job.state === 'pending_rpc'
        ? 'The archive service has not indexed ledger ' + (attempt.ledger ?? 0) + ' yet.'
        : left
          ? left + ' ' + (left === 1 ? 'ledger' : 'ledgers') + ' remaining until archive checkpoint ' + checkpoint +
            ' (about ' + minutes + ' ' + (minutes === 1 ? 'minute' : 'minutes') + ' at 5 seconds per ledger).'
          : job.state === 'assembling'
            ? 'Archive checkpoint ' + checkpoint + ' reached. Preparing the receipt proof…'
            : 'Waiting for the archive proof for checkpoint ' + checkpoint + '…',
    )
    await wait(Math.max(5000, Math.min(60_000, (job.retryAfterSeconds ?? 0) * 1000)))
    job = await collector.status(order.profile, txHash, signal)
  }
  const proof = await collector.bundle(order.profile, txHash, signal)
  if (!(proof instanceof Uint8Array)) throw Error('Expected an archive proof.')
  verifyReceipt(order, txHash, proof, setup.policy, setup.validators, attempt.ledger)
  await orders.update(txHash, { proof })
  signal.throwIfAborted()
  show({ ...current, proof })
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
