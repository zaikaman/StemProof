import { decodeMix, editRights, editionBlockers, type Format } from './editions'
export { editRights, requiredEdits } from './editions'
import { privateLicense, type Permission } from '../../../../packages/stellar/src/permission'
import { backupMix, db, history } from './mixRecovery'
export { history, backupMix, restoreMix } from './mixRecovery'
import {
  StrKey,
  TESTNET_USDC,
  type InlineGrantProof,
  checkFunding,
  lookup,
  marker,
  payoutTarget,
  recoverHash,
  simulate,
  type PayoutWallet,
  type SignedOrder,
  type StandingGrantInput,
} from '@stemproof/stellar'
import {
  arrangementInputs,
  licenseGrantDigest,
  licenseTermsDigest,
  licenseOrderDigest,
  renderArrangement,
  importRecording as inspectRecording,
  agreementDigest,
  verifyLicenseGrant,
  verifyInlineLicenseGrant,
  arrangementEditionDigest,
  arrangementSidecar,
  verifyArrangement,
} from '@stemproof/generated/stemproof.js'
import { CATALOG as net, ARRANGEMENT, ARRANGEMENT_ASSETS, arrangementProfile } from '../../../../packages/stellar/src/deployment'
import { getLimits, importRecording, pack, type Session } from '../audio/arrange'
import {
  OrderMaterializeError,
  authorize,
  download,
  enc,
  hex,
  recordOrder,
  recoverOrderWithProof,
  request,
  trust,
} from './api'
import { resolveCheckoutBrief, type Brief } from './brief'
import type { Licensing } from '../timeline/projects'
import { randomId } from '../orders/project'
import { unhex } from '../keys/keyfile'
import { ReceiptClient, ReceiptError, type ReceiptStatus } from '../receipts/client'
import { trustSnapshot, verifyOrderReceipt } from '../receipts/verify'
import { lockCheckout } from './checkoutIntent'
import { assertPaymentAttempt, submitCheckout, type SubmissionStage } from './submitCheckout'
import { parseAssetAmount, type AssetSymbol } from '../orders/money'
import { getActivePqKey, pqBindDigestHex, signWithActivePqKey, signBoundEvidence } from './pqSigning'
import { formatWalletPqBindText, PQ_CTX_EDITION, PQ_CTX_STANDING_GRANT } from '../../../../packages/stellar/src/pqKeys'

const api = '/api/v3/'
const assetsApi = '/api/v4/assets/'
const { networkId, checkout, nativeSac } = net
export type Listing = {
  active?: boolean
  seeded?: boolean
  id: string
  title: string
  tags?: string[]
  durationSeconds?: number
  genre?: string
  bpm?: number | null
  musicalKey?: string | null
  artistName: string
  channels: number
  frames: number
  grant: Omit<StandingGrantInput, 'slot'>
  pq?: InlineGrantProof
  grantSignature: string
  agreement: string
}
export function packName(row: Listing) {
  return row.seeded ? row.tags?.find(tag => tag.startsWith('Pack: '))?.slice(6) : undefined
}

export type SignedCut = { hybrid?: InlineGrantProof; masterDigest: string; format: Format; recipe: Uint8Array; signature: string; editionDigest: string }
export type Saved = {
  cuts?: SignedCut[]
  editionDigest?:string
  masterDigest?:string
  ledger?:number
  submissionStage?: SubmissionStage
  quoteHash?: string
  sequence?: string
  minTime?: string
  feeStroops?: string
  settlementMode?: 'plaintext' | 'confidential'
  viewKeyRef?: string
  zkProofRef?: string
  account: string
  txHash: string
  digest: string
  order: SignedOrder
  ids: string[]
  recipe: Uint8Array
  brief: Brief
  setup: Awaited<ReturnType<typeof trust>>
  expires: number
  state: 'pending' | 'settled' | 'failed'
  created: number
  proof?: Uint8Array
  artists?: string[]
  titles?: string[]
  projectId?: string
}
const LISTINGS_TTL_MS = 15_000
const listingsCache = new Map<string, { at: number; promise: Promise<Listing[]> }>()
export function invalidateListings() {
  listingsCache.clear()
}
export function listings(query = 'checkout=1', force = false): Promise<Listing[]> {
  const now = Date.now()
  if (!force) {
    const hit = listingsCache.get(query)
    if (hit && now - hit.at <= LISTINGS_TTL_MS) return hit.promise
  }
  const pending = (async (): Promise<Listing[]> => {
    const rows: Listing[] = await request('stems?' + query, undefined, 'GET', api)
    for (const row of rows) validateListing(row)
    return rows
  })()
  pending.catch(() => {
    if (listingsCache.get(query)?.promise === pending) listingsCache.delete(query)
  })
  listingsCache.set(query, { at: now, promise: pending })
  return pending
}
export function validateListing(row: Listing) {
  const g = row.grant
  const validEpoch = g.networkId === networkId && g.nativeSac === nativeSac && g.checkout === checkout &&
    (g.asset === nativeSac || g.asset === TESTNET_USDC.contractId)
  const encoded = enc(g)
  const pq = row.pq
  if (
    typeof row.title !== 'string' ||
    typeof row.artistName !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(row.id) ||
    hex(agreementDigest(row.agreement)) !== g.agreementDigest ||
    !validEpoch || !verifyLicenseGrant(encoded, unhex(row.grantSignature))
  )
    throw Error('Could not verify this catalog.')
  if (Boolean(g.pqKeyId) !== Boolean(pq) || (pq && (
      !verifyInlineLicenseGrant(encoded, unhex(pq.publicKey), unhex(pq.walletPqBindingSig), unhex(pq.pqSig)))))
    throw Error('Invalid ML-DSA-44 recording grant.')
}
const assetUrl = (id: string, suffix: string, base = api) => base + 'stems/' + encodeURIComponent(id) + '/' + suffix
export const previewUrl = (row: Listing) => assetUrl(row.id, 'preview', api)
async function load(id: string, suffix: string, title: string, base = api, signal?: AbortSignal, postBody?: object) {
  const r = await fetch(assetUrl(id, suffix, base), {
    ...(postBody ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(postBody) } : {}),
    signal: signal ?? null,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
  })
  if (!r.ok || Number(r.headers.get('Content-Length')) > 24 * 1024 * 1024) throw Error('Recording unavailable.')
  return importRecording(new File([await r.blob()], title))
}
export async function preview(listing: Listing, signal?:AbortSignal) {
  const source = await load(listing.id, 'preview', listing.title, api, signal)
  if (source.frames !== listing.frames || source.channels !== listing.channels)
    throw Error('Preview format changed.')
  return { ...source, listing }
}

export async function publishRecording(
  file: File,
  wallet: PayoutWallet,
  artistName: string,
  price: string,
  agreement: string,
  until: string,
  allowedFlags: number,
  metadata: { genre: string; bpm?: number; musicalKey?: string },
  settlement?: { assetSymbol?: AssetSymbol; payee?: string; payeeMuxId?: string },
  unlock?: { keyId: string; passphrase: string },
) {
  const { id: source } = await importRecording(file)
  const assetSymbol: AssetSymbol = settlement?.assetSymbol === 'USDC' ? 'USDC' : 'XLM'
  const minPrice = parseAssetAmount(price, assetSymbol)
  const now = Math.floor(Date.now() / 1000)
  const end = Date.parse(until + 'T00:00:00Z') / 1000
  if (
    !minPrice ||
    !Number.isSafeInteger(end) ||
    end <= now ||
    !artistName.trim() ||
    !agreement.trim() ||
    agreement.length > 16384 ||
    new TextEncoder().encode(agreement).length > 16384
  )
    throw Error('Enter an artist, positive price, future end date and agreement.')
  const owner = wallet.account
  const active = await getActivePqKey(owner)
  if (active?.keyId !== unlock?.keyId)
    throw Error('Your signing key changed. Check the active ML-DSA-44 key and enter its passphrase.')
  const payeeMuxId = settlement?.payeeMuxId?.trim() || undefined
  const deployment = net
  const grant = {
    networkId: deployment.networkId,
    checkout: deployment.checkout,
    nativeSac: deployment.nativeSac,
    asset: assetSymbol === 'USDC' ? TESTNET_USDC.contractId : deployment.nativeSac,
    ...(active && { pqKeyId: active.keyId }),
    source,
    musician: hex(StrKey.decodeEd25519PublicKey(owner)),
    payee: payeeMuxId ? payoutTarget(settlement?.payee?.trim() || owner, payeeMuxId).destination : owner,
    ...(payeeMuxId && { payeeMuxId }),
    minPrice: String(minPrice),
    validFrom: String(now - 15),
    validUntil: String(end),
    useCode: 1,
    allowedFlags,
    agreementDigest: hex(agreementDigest(agreement)),
  }
  const digest = licenseGrantDigest(enc(grant))
  let pq: InlineGrantProof | undefined
  if (active && unlock) {
    const signed = await signWithActivePqKey(owner, digest, PQ_CTX_STANDING_GRANT, unlock.passphrase)
    if (signed.pqKeyId !== active.keyId || wallet.account !== owner)
      throw Error('Signing key or wallet changed. Review the recording again.')
    // Bind this recording grant directly to its checkout contract so offline
    // verification stays self-contained without RPC access.
    const binding = await pqBindDigestHex(owner, active.keyId, grant.networkId, grant.checkout)
    const walletPqBindingSig = await wallet.signMessage(formatWalletPqBindText(binding))
    if (!verifyInlineLicenseGrant(enc(grant), active.publicKey, unhex(walletPqBindingSig), unhex(signed.pqSigHex)))
      throw Error('Invalid ML-DSA-44 recording grant.')
    pq = { publicKey: hex(active.publicKey), walletPqBindingSig, pqSig: signed.pqSigHex }
  }
  const grantSignature = await wallet.signApproval('publish stem', hex(digest))
  if (wallet.account !== owner || (await getActivePqKey(owner))?.keyId !== active?.keyId)
    throw Error('Signing key or wallet changed. Review the recording again.')
  if (!verifyLicenseGrant(enc(grant), unhex(grantSignature))) throw Error('Invalid recording signature.')
  const form = new FormData()
  form.set(
    'metadata',
    JSON.stringify({
      ...metadata,
      title: file.name.replace(/\.wav$/i, ''),
      artistName,
      grant,
      grantSignature,
      ...(pq && { pq }),
      agreement,
    }),
  )
  form.set('audio', file)
  const { id } = await request('stems', form, 'POST', api)
  invalidateListings()
  return id as string
}

export function licenseWindow(stems: Listing[]) {
  const validFrom = String(Math.max(Math.floor(Date.now() / 1000), ...stems.map((s) => +s.grant.validFrom)))
  const validUntil = String(Math.min(...stems.map((s) => +s.grant.validUntil)))
  return { validFrom, validUntil }
}

export function applyPermission(row: Listing, permission: Permission, account: string, licensing: Licensing) {
  if (permission.response?.confidentialMode) throw Error('Use encrypted checkout for this offer.')
  const scope = licensing.brief ?? licensing.ids
  const label = licensing.brief?.label ?? licensing.client.trim() + ' / ' + licensing.campaign.trim()
  if (!permission.signature || !permission.response || permission.stemId !== row.id ||
      permission.buyer !== account || permission.campaignId !== scope?.campaignId ||
      permission.recipientId !== scope.recipientId || permission.label !== label)
    throw Error('This permission belongs to another buyer, recording or campaign.')
  const { grant, terms } = privateLicense(row.grant, permission, account, permission.response, permission.signature)
  const { pq: _publicProof, ...listing } = row
  const pq = permission.response.hybrid
  return { ...listing, ...(pq && { pq }), grant, agreement: terms.agreement, grantSignature: permission.signature, signedTerms: terms }
}

export function prepareMixOrder(
  session: Session,
  account: string,
  licensing: Licensing,
  permissions: Permission[] = [],
) {
  if (session.sources.length < net.minLicenses || session.sources.length > net.maxLicenses) throw Error('Choose 1 to 16 licensed recordings.')
  const originals = session.sources.map((s) => {
    if (!s.listing) throw Error('Choose published recordings for checkout.')
    if (s.listing.grant.checkout !== checkout)
      throw Error('This project uses an older license. Replace the recording with its current catalog version.')
    validateListing(s.listing)
    return s.listing
  })
  const stems: (Listing & { signedTerms?: import('@stemproof/stellar').Terms })[] = originals.map(row => {
    const permission = permissions.find(p => p.stemId === row.id)
    return permission ? applyPermission(row, permission, account, licensing) : row
  })
  const orderAssets = new Set(stems.map(s => s.grant.asset ?? nativeSac))
  if (orderAssets.size > 1)
    throw Error('Mixed currencies (XLM and USDC). Swap recordings so every stem uses one currency.')
  const orderProfile = net
  const orderAsset = stems[0]!.grant.asset
  if (stems.every(s => s.grant.payee === account)) throw Error('Include a paid recording from another wallet.')
  const editor = hex(StrKey.decodeEd25519PublicKey(account))
  const { recipe, packed } = pack(session)
  const { flags, commitment } = JSON.parse(arrangementInputs(recipe, packed))
  const { validFrom, validUntil } = licenseWindow(stems)
  const brief = resolveCheckoutBrief({ ...licensing, validFrom, validUntil, imported: licensing.brief })
  const locked = stems.some((s) => !(s.grant.allowedFlags & 64))
  const privateTerms = stems.map(({ grant: g, agreement, title }, i) => {
    const required = flags[i] | 3
    const missing = required & ~g.allowedFlags
    if (missing & 3 || g.allowedFlags & 128) throw Error(title + ' needs approval before you can license this mix.')
    if (missing) {
      const edits = editRights.filter(([bit]) => bit & missing).map(([, label]) => label)
      throw Error(
        title + ' does not allow these edits (' + edits.join(', ') + '). Undo them or choose another recording.',
      )
    }
    const signed = stems[i]!.signedTerms
    if (signed) {
      if (signed.initialRecipe !== null && signed.initialRecipe !== commitment)
        throw Error(title + ' was signed for a different arrangement. Request permission again.')
      return signed
    }
    return {
      salt: randomId(),
      campaignId: brief.campaignId,
      recipientId: brief.recipientId,
      editor,
      useCode: 1,
      validFrom,
      validUntil,
      flags: g.allowedFlags,
      initialRecipe: locked ? commitment : null,
      agreement,
    }
  })
  const inlinePqKeys: string[] = []
  const compact = (value: string) => 'b64:' + btoa(String.fromCharCode(...unhex(value)))
  const items = stems.map(({ pq, grant: { networkId: _networkId, checkout: _checkout, nativeSac: _nativeSac, asset: _asset, ...g }, grantSignature }, slot) => {
    const key = pq && compact(pq.publicKey)
    if (key && !inlinePqKeys.includes(key)) inlinePqKeys.push(key)
    return {
      ...g,
      slot,
      grantSignature,
      ...(pq && {
        inlinePqIndex: inlinePqKeys.indexOf(key!),
        pqSig: compact(pq.pqSig),
        walletPqBindingSig: pq.walletPqBindingSig,
      }),
      price: g.payee === account ? '0' : g.minPrice,
      grantedFlags: g.allowedFlags & 1023,
      terms: hex(licenseTermsDigest(enc(privateTerms[slot]))),
    }
  })
  const purchase = {
    networkId: orderProfile.networkId,
    checkout: orderProfile.checkout,
    nativeSac: orderProfile.nativeSac,
    ...(orderAsset ? { asset: orderAsset } : {}),
    ...(inlinePqKeys.length && { inlinePqKeys }),
    payer: account,
    orderId: randomId(),
    items,
  }
  const order = { purchase, privateTerms, profile: orderProfile.epoch }
  if (enc(order).length + 2 * recipe.length + 9000 > 128 * 1024)
    throw Error('The combined grants and agreements exceed the private manifest limit. Choose fewer recordings.')
  const digest = hex(licenseOrderDigest(enc(purchase)))
  return { order, orderProfile, digest, stems, originals, recipe, brief }
}

export async function purchaseMix(
  session: Session,
  wallet: PayoutWallet,
  licensing: Licensing,
  projectId: string,
  password?: string,
  permissions: Permission[] = [],
) {
  const account = wallet.account
  if ((await history(account)).some((s) => s.state === 'pending'))
    throw Error('Resolve the pending checkout before paying again.')
  const { order, orderProfile, digest, stems, originals, recipe, brief } =
    prepareMixOrder(session, account, licensing, permissions)
  const { purchase } = order
  const setup = await trust(orderProfile)
  const candidate = await simulate(purchase, digest, orderProfile)
  let saved!: Saved
  let portable: Blob | undefined
  await submitCheckout({
    profile: orderProfile,
    purchase,
    candidate,
    wallet,
    lockIntent: () => lockCheckout(orderProfile, purchase, candidate, wallet, stems.map((s) => s.id)),
    async reservePending(frozen) {
      saved = {
        projectId,
        artists: stems.map((s) => s.artistName),
        titles: stems.map((s) => s.title),
        account,
        txHash: frozen.txHash,
        quoteHash: frozen.quoteHash,
        sequence: frozen.sequence,
        minTime: frozen.minTime,
        feeStroops: frozen.feeStroops,
        submissionStage: frozen.submissionStage,
        digest,
        order,
        ids: stems.map((s) => s.id),
        recipe,
        brief,
        setup,
        expires: frozen.expires,
        state: 'pending',
        created: Date.now(),
      }
      await db.transaction('rw', db.orders, async () => {
        if ((await history(account)).some((s) => s.state === 'pending'))
          throw Error('Resolve the pending checkout before paying again.')
        await db.orders.add(saved)
      })
    },
    async markStage(txHash, stage) {
      saved = { ...saved, submissionStage: stage }
      await db.orders.update(txHash, { submissionStage: stage })
    },
    async cancelUnsigned(txHash) {
      await db.transaction('rw', db.orders, async () => {
        const row = await db.orders.get(txHash)
        if (row && (row.submissionStage === 'reserved' || row.submissionStage === 'registered')) {
          await db.orders.delete(txHash)
        }
      })
      saved = { ...saved, state: 'failed' }
    },
    async recheckPreconditions(currentCandidate) {
      const { ledger } = await checkFunding(purchase, currentCandidate, orderProfile)
      if (ledger + 2 > JSON.parse(new TextDecoder().decode(setup.policy)).lastLedger)
        throw Error('Refresh the trust policy before checkout.')
      const current = await listings('checkout=1', true)
      if (originals.some((s) => !current.some((x) => x.id === s.id && x.grantSignature === s.grantSignature)))
        throw Error('A listing changed. Refresh the catalog.')
    },
    async onBeforeBroadcast() {
      if (password) {
        portable = await backupMix(saved, password)
        download('purchase-' + saved.txHash.slice(0, 12) + '.sporder', portable)
      }
    },
  })
  return saved
}

export async function cancelUnsignedMixOrder(account: string, txHash: string): Promise<boolean> {
  return db.transaction('rw', db.orders, async () => {
    const row = await db.orders.get(txHash)
    if (!row || row.account !== account) return false
    if (row.submissionStage !== 'reserved' && row.submissionStage !== 'registered') return false
    await db.orders.delete(txHash)
    return true
  })
}

export type Delivery = Awaited<ReturnType<typeof collect>>
export type DeliveryStep = 'receipt' | 'originals' | 'signature'

function pause(seconds: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, seconds * 1000)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

type CatalogOrderRow = { order_digest: string; order_id: string; tx_hash: string; ledger: number }

async function checkCatalogOrder(
  api: string,
  payer: string,
  orderId: string,
  digest: string,
  txHash: string,
): Promise<{ status: 'present'; ledger: number } | { status: 'absent' } | { status: 'unavailable' }> {
  try {
    const recorded: CatalogOrderRow[] = await request(
      'orders?payer=' + encodeURIComponent(payer),
      undefined,
      'GET',
      api,
    )
    const conflicts = recorded.filter(
      (r) =>
        (r.tx_hash === txHash || r.order_id === orderId) &&
        !(r.tx_hash === txHash && r.order_id === orderId && r.order_digest === digest && r.ledger > 0),
    )
    if (conflicts.length > 0) {
      throw new OrderMaterializeError('conflict', 'Order conflict: this order or transaction hash belongs to another purchase.')
    }
    const match = recorded.find(
      (r) => r.tx_hash === txHash && r.order_digest === digest && r.order_id === orderId && r.ledger > 0,
    )
    return match ? { status: 'present', ledger: Number(match.ledger) } : { status: 'absent' }
  } catch (error) {
    if (error instanceof OrderMaterializeError) throw error
    return { status: 'unavailable' }
  }
}

async function pollCollectorOnce(
  collector: ReceiptClient,
  profile: string,
  txHash: string,
  signal: AbortSignal,
): Promise<{ job: ReceiptStatus | null; notFound: boolean; retrySeconds: number }> {
  try {
    const job = await collector.status(profile, txHash, signal)
    return { job, notFound: false, retrySeconds: Math.max(5, Math.min(120, job.retryAfterSeconds ?? 5)) }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof ReceiptError && error.status === 404) {
      try {
        const job = await collector.register(profile, txHash, signal)
        return { job, notFound: false, retrySeconds: Math.max(5, Math.min(120, job.retryAfterSeconds ?? 5)) }
      } catch (regError) {
        signal.throwIfAborted()
        const retry = regError instanceof ReceiptError ? regError.retryAfterSeconds : null
        return { job: null, notFound: true, retrySeconds: Math.max(5, Math.min(120, retry ?? 5)) }
      }
    }
    const retry = error instanceof ReceiptError ? error.retryAfterSeconds : null
    return { job: null, notFound: false, retrySeconds: Math.max(5, Math.min(120, retry ?? 5)) }
  }
}

export async function collect(saved: Saved, wallet: PayoutWallet, progress: (s: string, step: DeliveryStep, nextCheck?: number) => void,
  signal = new AbortController().signal, unlock?: (label: string) => Promise<string>) {
  const { order, txHash, digest, ids, setup, brief, recipe } = saved
  const profile = order.profile
  const deployment = arrangementProfile(profile)
  trustSnapshot(deployment, setup)
  assertPaymentAttempt(saved)
  const api =
    deployment.epoch === ARRANGEMENT.epoch ? '/api/v3/previous/' :
    deployment.epoch === ARRANGEMENT_ASSETS.epoch
      ? assetsApi
      : deployment.status === 'recovery-only'
        ? '/api/v3/history/'
        : '/api/v3/'
  const { purchase, privateTerms } = order
  const expectedDigest = hex(licenseOrderDigest(enc(purchase)))
  if (saved.account !== purchase.payer || purchase.networkId !== deployment.networkId || purchase.checkout !== deployment.checkout ||
      purchase.nativeSac !== deployment.nativeSac || wallet.account !== purchase.payer || expectedDigest !== digest)
    throw Error('Check the paying wallet and order.')
  if (saved.state === 'failed') throw Error('This checkout failed.')

  const collector = new ReceiptClient(location.origin)
  let proof: Uint8Array | undefined = saved.proof
  let settledLedger: number | undefined = saved.ledger
  let confirmed = saved.state === 'settled'
  let catalogRecorded = false
  let collectorJob: ReceiptStatus | null = null
  let collectorBlocked: ReceiptStatus | null = null
  let rpcConfirmed = false
  let transientFailures = 0

  if (proof) {
    const verified = verifyOrderReceipt(order, txHash, digest, proof, setup.policy, setup.validators, true, settledLedger)
    settledLedger = verified.ledger
  }

  // Provably unsigned crash recovery: cancel cleanly only when nothing was captured or settled.
  if (saved.submissionStage === 'reserved' || saved.submissionStage === 'registered') {
    const status = await collector.status(profile, txHash, signal).catch((error) => {
      if (error instanceof ReceiptError && error.status === 404) return null
      throw error
    })
    const rpc = await lookup(order, txHash, digest, signal)
    assertPaymentAttempt(saved, rpc)
    const cat = await checkCatalogOrder(api, wallet.account, purchase.orderId, digest, txHash)
    const captured =
      status && (status.state === 'waiting_archive' || status.state === 'assembling' || status.state === 'available')
    if (captured || rpc || cat.status === 'present') {
      await db.orders.update(txHash, { submissionStage: 'send_started' })
    } else if (
      cat.status === 'absent' &&
      (!status || status.state === 'pending_rpc' || (status.state === 'blocked' && status.reason === 'unobserved'))
    ) {
      await db.orders.delete(txHash)
      throw Error('Checkout stopped before wallet signing. No payment was sent; you can start a new checkout.')
    }
  }

  async function tryMaterialize(): Promise<boolean> {
    if (catalogRecorded) return true
    try {
      const res = await recordOrder(purchase, txHash, ids, api)
      catalogRecorded = true
      settledLedger = res.ledger
      return true
    } catch (error) {
      if (error instanceof OrderMaterializeError && (error.kind === 'conflict' || error.kind === 'invalid')) {
        throw error
      }
      if (error instanceof OrderMaterializeError && error.kind === 'unconfirmed' && proof) {
        const res = await recoverOrderWithProof(purchase, txHash, ids, proof, api)
        catalogRecorded = true
        settledLedger = res.ledger
        return true
      }
      return false
    }
  }

  while (!proof || !catalogRecorded) {
    signal.throwIfAborted()
    if (!catalogRecorded) {
      const cat = await checkCatalogOrder(api, wallet.account, purchase.orderId, digest, txHash)
      if (cat.status === 'present') {
        catalogRecorded = true
        settledLedger = cat.ledger
      }
    }
    if (!rpcConfirmed && !proof && !confirmed) {
      const attempt = await lookup(order, txHash, digest, signal)
      assertPaymentAttempt(saved, attempt)
      signal.throwIfAborted()
      if (attempt) {
        if (attempt.stage !== 'confirmed') {
          await db.orders.update(txHash, { state: 'failed' })
          throw Error('Transaction failed.')
        }
        rpcConfirmed = true
        confirmed = true
        settledLedger = attempt.ledger ?? settledLedger
      }
    }
    if (!proof) {
      const polled = await pollCollectorOnce(collector, profile, txHash, signal)
      collectorJob = polled.job
      if (polled.job?.state === 'blocked') {
        collectorBlocked = polled.job
      } else if (polled.job?.state === 'available') {
        const bundle = await collector.bundle(profile, txHash, signal)
        const verified = verifyOrderReceipt(order, txHash, digest, bundle, setup.policy, setup.validators, true, settledLedger)
        proof = bundle
        settledLedger = verified.ledger
        transientFailures = 0
        await db.orders.update(txHash, { proof, ledger: settledLedger })
      } else if (!polled.job) {
        transientFailures++
      } else {
        transientFailures = 0
      }
    }
    if (!catalogRecorded && (proof || rpcConfirmed || confirmed)) {
      await tryMaterialize()
    }
    if (proof && catalogRecorded) {
      confirmed = true
      await db.orders.update(txHash, { proof, state: 'settled', ...(settledLedger !== undefined ? { ledger: settledLedger } : {}) })
      break
    }
    if (!proof && !rpcConfirmed && !catalogRecorded && (Date.now() / 1000 >= saved.expires || collectorBlocked)) {
      const result = await marker(order, digest)
      if (result.state === 'conflict') {
        throw Error('This order ID belongs to another purchase.')
      }
      if (result.state === 'matching') {
        const recovered = await recoverHash(order, digest, result.ledger)
        if (recovered) {
          if (recovered.txHash !== txHash) {
            throw Error('Payment mismatch detected for this order. Keep transaction hash ' + txHash + ' and do not pay again.')
          }
          assertPaymentAttempt(saved, recovered)
          rpcConfirmed = true
          confirmed = true
          settledLedger = recovered.ledger ?? result.ledger
          await tryMaterialize()
          if (proof && catalogRecorded) {
            await db.orders.update(txHash, { proof, state: 'settled', ...(settledLedger !== undefined ? { ledger: settledLedger } : {}) })
            break
          }
          continue
        }
        if (collectorBlocked) {
          throw Error(
            'Payment settled at ledger ' +
              result.ledger +
              ', but receipt evidence is unavailable. Keep transaction hash ' +
              txHash +
              ' for recovery and do not pay again.',
          )
        }
      }
      if (
        result.state === 'absent' &&
        result.closeTime > saved.expires &&
        !catalogRecorded &&
        (!collectorJob || collectorJob.state === 'pending_rpc' || collectorJob.reason === 'unobserved') &&
        !(collectorBlocked && collectorBlocked.reason !== 'unobserved')
      ) {
        await db.orders.update(txHash, { state: 'failed' })
        throw Error('Checkout expired without payment.')
      }
    }
    if (!proof && collectorBlocked) {
      const payment = confirmed || rpcConfirmed || catalogRecorded ? 'Payment confirmed. ' : ''
      throw Error(payment + 'Receipt blocked. Reason: ' + (collectorBlocked.reason ?? 'unknown') +
        '. Keep transaction hash ' + txHash + ' for recovery in Library and do not pay again.')
    }
    if (!proof && transientFailures > 5) {
      throw Error('Receipt service unavailable. Keep transaction hash ' + txHash + ' for recovery and do not pay again.')
    }
    const seconds = Math.max(5, Math.min(120, collectorJob?.retryAfterSeconds ?? 5))
    const label = proof
      ? 'Evidence verified. Recording order in catalog.'
      : collectorJob?.state === 'waiting_archive'
        ? 'Waiting for the Stellar archive. This can take a few minutes.'
        : collectorJob?.state === 'assembling'
          ? 'Preparing verification evidence.'
          : confirmed
            ? 'Payment confirmed. Waiting for verification evidence.'
            : 'Waiting for payment confirmation and receipt evidence.'
    progress(
      (confirmed || catalogRecorded ? 'Payment confirmed' : 'Checking payment') +
        ' · ' +
        purchase.items.filter((i) => BigInt(i.price) > 0n).length +
        ' paid recordings. ' +
        label +
        ' Delivery will continue automatically.',
      'receipt',
      Date.now() + seconds * 1000,
    )
    await pause(seconds, signal)
  }

  if (!proof) throw Error('Missing verified evidence.')
  const verifiedProof = proof
  const payment = 'Payment confirmed'
  progress(
    payment +
      ' · ' +
      purchase.items.filter((i) => BigInt(i.price) > 0n).length +
      ' paid recordings. Checking ledger evidence…',
    'receipt',
  )

  const sources = []
  for (const [i, id] of ids.entries()) {
    signal.throwIfAborted()
    progress(
      payment +
        ' · Evidence available · ' +
        i +
        ' of ' +
        ids.length +
        ' originals verified. Approve access to recording ' +
        (i + 1) +
        '.',
      'originals',
    )
    const auth = await authorize(wallet, 'download_original', id, { api, deployment })
    signal.throwIfAborted()
    const source = await load(id, 'original', id, api, signal, {
      mode: 'buyer',
      payer: wallet.account,
      orderId: purchase.orderId,
      ...auth,
    })
    if (source.id !== purchase.items[i]?.source) throw Error('The delivered recording does not match the license.')
    sources.push(source)
  }
  const { packed } = pack({ sources, tracks: [], clips: [] })
  const lengths = sources.map(s => s.frames)
  function blocks(candidate: Uint8Array) {
    return editionBlockers(candidate, lengths, privateTerms, saved.titles ?? ids)
  }
  let cuts = (await db.orders.get(txHash))?.cuts ?? []
  function signCut(candidate: Uint8Array, label: Format, signer: PayoutWallet) {
    const bytes = candidate.slice()
    if (signer.account !== purchase.payer || bytes[1] !== 1) throw Error('Reconnect the purchasing wallet.')
    const denied = blocks(bytes)
    if (denied.length) throw Error(denied.join('. '))
    const actual: number[] = JSON.parse(arrangementInputs(bytes, packed)).flags
    if (actual.some((flags, i) => flags & ~privateTerms[i]!.flags))
      throw Error('The signed terms do not cover this arrangement.')
    return sign(bytes, label, signer, original.saved.masterDigest)
  }
  async function sign(recipe: Uint8Array, label: Format | 'master', wallet: PayoutWallet, originalDigest?: string) {
    const wav = renderArrangement(recipe, packed)
    const edition = {
      transactionHash: txHash,
      editor: privateTerms[0]!.editor,
      recipe: hex(recipe),
      masterDigest: JSON.parse(inspectRecording(wav)).digest,
      signature: '00'.repeat(64),
    }
    if (recipe[1] && edition.masterDigest === originalDigest)
      throw Error('This edit sounds identical to the original master. Choose another edit or use the master.')
    const manifest = {
      schema: purchase.asset ? 'stemproof/manifest/4' : 'stemproof/manifest/3',
      purchase,
      privateTerms,
      edition,
    }
    if (!recipe[1]) progress(
      lengths.length + ' originals verified. Sign the lossless edition to bind this arrangement to the receipt.',
      'signature',
    )
    signal.throwIfAborted()
    const editionDigest = hex(arrangementEditionDigest(enc(manifest)))
    const existing = cuts.find(c => c.editionDigest === editionDigest)
    const active = purchase.asset && unlock ? await getActivePqKey(wallet.account) : undefined
    const hybrid = existing?.hybrid ?? (active && unlock
      ? await signBoundEvidence(wallet, active, editionDigest, PQ_CTX_EDITION, purchase.checkout, unlock)
      : undefined)
    if (hybrid) Object.assign(edition, { hybrid })
    edition.signature = existing?.signature ?? await wallet.signApproval('sign edition', editionDigest)
    signal.throwIfAborted()
    const backup = arrangementSidecar(enc(manifest), packed, verifiedProof)
    const ledger = verifyArrangement(wav, backup, enc(brief), setup.policy, setup.validators)
    const evidence = { editionDigest, masterDigest: edition.masterDigest as string, ledger }
    if (label === 'master') {
      await db.orders.update(txHash, { proof: verifiedProof, state: 'settled', ...evidence })
    } else if (!existing) {
      const cut = { ...(hybrid && { hybrid }), format: label, recipe, signature: edition.signature, editionDigest, masterDigest: evidence.masterDigest }
      cuts = await db.transaction('rw', db.orders, async () => {
        const row = await db.orders.get(txHash)
        if (!row || row.digest !== saved.digest) throw Error('Reopen the original purchase before saving edits.')
        const next = [...(row.cuts ?? []).filter(c => c.editionDigest !== editionDigest), cut]
        await db.orders.update(txHash, { cuts: next })
        return next
      })
    }
    const currentOrder = await db.orders.get(txHash)
    return {
      wav,
      backup,
      hybridSigned: Boolean(hybrid),
      brief: enc(brief),
      ...setup,
      ledger,
      saved: {
        ...saved,
        ...(currentOrder?.settlementMode ? { settlementMode: currentOrder.settlementMode } : {}),
        ...(currentOrder?.viewKeyRef ? { viewKeyRef: currentOrder.viewKeyRef } : {}),
        ...(currentOrder?.zkProofRef ? { zkProofRef: currentOrder.zkProofRef } : {}),
        ...evidence,
        state: 'settled' as const,
      },
      edition: label === 'master' ? txHash.slice(0, 12) : (existing?.format ?? label) + '-' + editionDigest.slice(0, 12),
      signedCuts: () => cuts,
      txHash,
      orderId: purchase.orderId,
      orderDigest: digest,
      recipeHex: edition.recipe,
      frames: new DataView(recipe.buffer, recipe.byteOffset).getUint32(2),
      recordings: ids.length,
      blocks,
    }
  }
  const original = await sign(recipe, 'master', wallet)
  return { ...original, signCut }
}

export function resetEdit(session: Session, index: number, bit: number): Session {
  const { sources, tracks, clips } = session
  const first = clips.find((c) => c.source === index)
  const next = clips.filter((c) => bit !== 256 || c.source !== index || c === first)
  const used = tracks.filter((_, i) => next.some((c) => c.track === i))
  return {
    sources,
    tracks: used.map((t) => {
      if (!next.some((c) => c.source === index && tracks[c.track] === t)) return t
      if (bit === 512) return { ...t, pan: 0 }
      if (bit === 32) return { ...t, mute: false, gain: t.gain || getLimits().unity }
      return bit === 16 ? { ...t, gain: getLimits().unity } : t
    }),
    clips: next.map((c) => ({
      ...c,
      track: used.indexOf(tracks[c.track]!),
      ...(c.source === index && bit === 4 ? { from: 0, to: sources[index]!.frames } : {}),
      ...(c.source === index && bit === 16 ? { fadeIn: 0, fadeOut: 0 } : {}),
      ...(c.source === index && bit === 8 ? { start: 0 } : {}),
    })),
  }
}

export async function renewMix(row: Saved): Promise<Session> {
  const rows = await listings('checkout=1', true)
  const sources = []
  const { purchase } = row.order
  for (const item of purchase.items) {
    const match = rows.find(({ grant }) => grant.source === item.source && grant.payee === item.payee &&
      (grant.asset ?? grant.nativeSac) === (purchase.asset ?? purchase.nativeSac) && (!item.pqKeyId || (grant.checkout === purchase.checkout && grant.pqKeyId)))
    if (!match) throw Error('A recording is no longer listed. Open the original project to find a replacement.')
    sources.push(await preview(match))
  }
  const bytes = row.recipe
  const { tracks, clips } = decodeMix(bytes)
  const next = { sources, tracks, clips }
  const { recipe, packed } = pack(next)
  arrangementInputs(recipe, packed)
  if (
    hex(recipe) !== hex(bytes) ||
    tracks.some((_, i) => new Set(clips.filter((c) => c.track === i).map((c) => c.source)).size !== 1)
  )
    throw Error('Could not restore the original arrangement.')
  return next
}
