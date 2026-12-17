import { Dexie, type Table } from 'dexie'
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
  termsDigest,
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
import { enc, hex, record, TESTNET, trust, type Stem } from './api'
import type { MonoSource } from '../media/import'

type Brief = {
  schema: string
  campaignId: string
  recipientId: string
  label: string
  useCode: number
  useAt: string
}
type Journal = {
  order: SignedOrder
  brief: Brief
  mix: Arrangement
  stems: Stem[]
  sources: MonoSource[]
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
const db = new Dexie('stemproof-standing')
db.version(1).stores({ orders: 'txHash,account,created' })
export const orders: Table<Journal, string> = db.table('orders')
export type { Journal }
export function blocked(stems: Stem[], mix: Arrangement) {
  return stems.flatMap(({ grant: g, title, artistName, frames }, i) => {
    const t = mix.tracks[i]!
    const needed = [
      true,
      true,
      t.inFrame !== 0 || t.outFrame !== frames,
      t.startFrame !== 0,
      t.gainQ16 !== 65536,
      t.mute || t.gainQ16 === 0,
    ]
    if (g.allowedFlags & 128) return [artistName + ' · ' + title + ' requires manual review.']
    return ['distribution', 'private source handoff', 'trim', 'offset', 'gain', 'mute']
      .filter((_, j) => needed[j] && !(g.allowedFlags & (1 << j)))
      .map((op) => artistName + ' · ' + title + ' does not allow ' + op + '.')
  })
}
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
) {
  const account = wallet.account,
    editor = hex(StrKey.decodeEd25519PublicKey(account))
  const { networkId, checkout, nativeSac, epoch: profile } = TESTNET
  if (blocked(stems, mix).length || /[\p{Cc}\p{Cf}]/u.test(client + campaign))
    throw Error('Check the grant restrictions and campaign text.')
  const setup = await trust()
  const brief = {
    schema: 'stemproof/brief/1',
    campaignId: randomId(),
    recipientId: randomId(),
    label: client.trim() + ' / ' + campaign.trim(),
    useCode: 1,
    useAt: validFrom,
  }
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
    useCode: 1,
    validFrom,
    validUntil,
    flags: flags[i]!,
    initialRecipe: flags.every((f) => f & 64) ? null : hex(recipe),
    agreement: s.agreement,
  }))
  const items = stems.map(({ grant: { networkId, checkout, nativeSac, ...item }, grantSignature }, i) => ({
    ...item,
    grantSignature,
    grantedFlags: flags[i]!,
    price: item.minPrice,
    terms: hex(termsDigest(enc(privateTerms[i]))),
  }))
  const purchase = { networkId, checkout, nativeSac, orderId: randomId(), payer: account, items }
  const order = { profile, purchase, privateTerms }
  const digest = validateOrder(enc(order), setup.policy)
  const candidate = await simulate(purchase, digest, TESTNET)
  const signed = await wallet.sign(candidate.envelopeXdr, { purchase, candidate })
  const { txHash } = inspect(purchase, signed, TESTNET, true, candidate)
  const { ledger } = await checkFunding(purchase, candidate, TESTNET)
  if (ledger + 2 > JSON.parse(new TextDecoder().decode(setup.policy)).lastLedger)
    throw Error('The review policy is close to expiry. Refresh the trusted ledger range before paying.')
  const journal = {
    expires: Number(candidate.maxTime),
    account,
    order,
    brief,
    mix,
    stems,
    sources,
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
  signal: AbortSignal,
  show: (j: Journal) => void,
  status: (s: string) => void,
) {
  const { order, txHash, digest, setup } = j
  const collector = new ReceiptClient(location.origin)
  const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 5000))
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
  const current = { ...j, attempt }
  paymentSummary(order, attempt, digest)
  await orders.update(txHash, { attempt })
  signal.throwIfAborted()
  show(current)
  if (attempt.stage !== 'confirmed') throw Error('Transaction failed. No musician payouts settled.')
  if (j.proof) {
    verifyReceipt(order, txHash, j.proof, setup.policy, setup.validators, attempt.ledger)
    status('Offline evidence verified')
    return
  }
  void record(
    order.purchase,
    txHash,
    j.stems.map((s) => s.id),
  ).catch(() => status('Order saved locally. Remote history unavailable.'))
  status('Registering the archive request…')
  let job = await collector.register(order.profile, txHash, signal)
  while (true) {
    signal.throwIfAborted()
    if (job instanceof Uint8Array) throw Error('Unexpected collector response.')
    if (job.state === 'blocked') throw Error('Archive pending review. Reopen this order to check again.')
    if (job.state === 'available') break
    const head = await import('@stemproof/stellar')
      .then((m) => m.rpcServer(TESTNET).getLatestLedger())
      .catch(() => null)
    const left = head
      ? Math.max(0, Math.floor(((attempt.ledger ?? 0) + 1) / 64) * 64 + 63 - head.sequence)
      : 0
    status(left ? left + ' ledgers until the archive checkpoint' : 'Waiting for the archive proof…')
    await wait()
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
export async function sign(j: Journal, wallet: PayoutWallet, recut: boolean) {
  if (!j.proof || wallet.account !== j.account) throw Error('Reconnect the paying wallet.')
  const { purchase, privateTerms } = j.order
  const arrangement = recut ? cut(j.mix, 0, SIX_SECONDS) : j.mix
  const recipe = encodeArrangement(arrangement, recut ? 1 : 0)
  checkRecipe(
    recipe,
    j.sources.map((s) => s.frames),
    privateTerms.map((t) => t.flags),
  )
  const pcm = j.sources.map((s) => s.pcm) as [Uint8Array, Uint8Array, Uint8Array]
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
  const manifest = { schema: 'stemproof/manifest/2', purchase, privateTerms, edition }
  edition.signature = await wallet.signApproval('sign edition', hex(editionDigest(enc(manifest))))
  const ctx = new DeliveryContext(enc(j.brief), j.setup.policy, j.setup.validators, j.proof)
  try {
    if (!JSON.parse(ctx.inspect(enc(manifest), ...pcm)).private)
      throw Error('This edition did not pass offline verification.')
    return new Uint8Array(ctx.write('private', enc(manifest), ...pcm))
  } finally {
    ctx.free()
  }
}
