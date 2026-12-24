import { decodeMix, editRights, editionBlockers, type Format } from './editions'
export { editRights, requiredEdits } from './editions'
import { privateLicense, type Permission } from '../../../../packages/stellar/src/permission'
import { backupMix, db, history } from './mixRecovery'
export { history, backupMix, restoreMix } from './mixRecovery'
import {
  StrKey,
  checkFunding,
  inspect,
  lookup,
  marker,
  simulate,
  broadcast,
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
  arrangementEditionDigest,
  arrangementSidecar,
  verifyArrangement,
} from '@stemproof/generated/stemproof.js'
import { ARRANGEMENT as net, HISTORICAL_ARRANGEMENT as previous } from '../../../../packages/stellar/src/deployment'
import { getLimits, importRecording, pack, type Session } from '../audio/arrange'
import { authorize, download, enc, hex, request, trust } from './api'
import { resolveCheckoutBrief, type Brief } from './brief'
import type { Licensing } from '../timeline/projects'
import { randomId } from '../orders/project'
import { unhex } from '../keys/keyfile'
import { ReceiptClient, ReceiptError } from '../receipts/client'
import { parseXlm } from '../orders/money'

const api = '/api/v3/'
const { networkId, checkout, nativeSac, epoch: profile } = net
const context = { networkId, checkout, nativeSac }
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
  grantSignature: string
  agreement: string
}
export function packName(row: Listing) {
  return row.seeded ? row.tags?.find(tag => tag.startsWith('Pack: '))?.slice(6) : undefined
}

export type SignedCut = { masterDigest: string; format: Format; recipe: Uint8Array; signature: string; editionDigest: string }
export type Saved = {
  cuts?: SignedCut[]
  editionDigest?:string
  masterDigest?:string
  ledger?:number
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
  if (
    typeof row.title !== 'string' ||
    typeof row.artistName !== 'string' ||
    g.networkId !== networkId ||
    g.checkout !== checkout ||
    g.nativeSac !== nativeSac ||
    !/^[0-9a-f-]{36}$/.test(row.id) ||
    hex(agreementDigest(row.agreement)) !== g.agreementDigest ||
    !verifyLicenseGrant(enc(g), unhex(row.grantSignature))
  )
    throw Error('Could not verify this catalog.')
}
const assetUrl = (id: string, suffix: string, base = api) => base + 'stems/' + encodeURIComponent(id) + '/' + suffix
export const previewUrl = (row: Listing) => assetUrl(row.id, 'preview')
async function load(id: string, suffix: string, title: string, base = api, signal?: AbortSignal) {
  const r = await fetch(assetUrl(id, suffix, base), { signal:signal??null, credentials: 'omit', redirect: 'error', cache: 'no-store' })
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
) {
  const { id: source } = await importRecording(file)
  const minPrice = parseXlm(price)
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
  const grant = {
    ...context,
    source,
    musician: hex(StrKey.decodeEd25519PublicKey(wallet.account)),
    payee: wallet.account,
    minPrice: String(minPrice),
    validFrom: String(now - 15),
    validUntil: String(end),
    useCode: 1,
    allowedFlags,
    agreementDigest: hex(agreementDigest(agreement)),
  }
  const grantSignature = await wallet.signApproval('publish stem', hex(licenseGrantDigest(enc(grant))))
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
      agreement,
    }),
  )
  form.set('audio', file)
  await request('stems', form, 'POST', api)
  invalidateListings()
}

export function licenseWindow(stems: Listing[]) {
  const validFrom = String(Math.max(Math.floor(Date.now() / 1000), ...stems.map((s) => +s.grant.validFrom)))
  const validUntil = String(Math.min(...stems.map((s) => +s.grant.validUntil)))
  return { validFrom, validUntil }
}

export function applyPermission(row: Listing, permission: Permission, account: string, licensing: Licensing) {
  const scope = licensing.brief ?? licensing.ids
  const label = licensing.brief?.label ?? licensing.client.trim() + ' / ' + licensing.campaign.trim()
  if (!permission.signature || !permission.response || permission.stemId !== row.id ||
      permission.buyer !== account || permission.campaignId !== scope?.campaignId ||
      permission.recipientId !== scope.recipientId || permission.label !== label)
    throw Error('This permission belongs to another buyer, recording or campaign.')
  const { grant, terms } = privateLicense(row.grant, permission, account, permission.response, permission.signature)
  return { ...row, grant, agreement: terms.agreement, grantSignature: permission.signature, signedTerms: terms }
}

export async function purchaseMix(
  session: Session,
  wallet: PayoutWallet,
  licensing: Licensing,
  projectId: string,
  password?: string,
  permissions: Permission[] = [],
) {
  if (!session.sources.length || session.sources.length > 16) throw Error('Choose 1 to 16 licensed recordings.')
  const originals = session.sources.map((s) => {
    if (!s.listing) throw Error('Choose published recordings for checkout.')
    return s.listing
  })
  const account = wallet.account
  if ((await history(account)).some((s) => s.state === 'pending'))
    throw Error('Resolve the pending checkout before paying again.')
  const stems: (Listing & { signedTerms?: import('@stemproof/stellar').Terms })[] = originals.map(row => {
    const permission = permissions.find(p => p.stemId === row.id)
    return permission ? applyPermission(row, permission, account, licensing) : row
  })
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
  const items = stems.map(({ grant: { networkId: _networkId, checkout: _checkout, nativeSac: _nativeSac, ...g }, grantSignature }, slot) => ({
    ...g,
    slot,
    grantSignature,
    price: g.payee === account ? '0' : g.minPrice,
    grantedFlags: g.allowedFlags & 1023,
    terms: hex(licenseTermsDigest(enc(privateTerms[slot]))),
  }))
  const purchase = { ...context, payer: account, orderId: randomId(), items }
  const order = { purchase, privateTerms, profile }
  if (enc(order).length + 2 * recipe.length + 1024 > 128 * 1024)
    throw Error('The combined agreements exceed the private manifest limit.')
  const digest = hex(licenseOrderDigest(enc(purchase)))
  const setup = await trust(net, api)
  const candidate = await simulate(purchase, digest, net)
  const signed = await wallet.sign(candidate.envelopeXdr, { purchase, candidate })
  const { txHash } = inspect(purchase, signed, net, true, candidate)
  const { ledger } = await checkFunding(purchase, candidate, net)
  if (ledger + 2 > JSON.parse(new TextDecoder().decode(setup.policy)).lastLedger)
    throw Error('Refresh the trust policy before checkout.')
  const current = await listings('checkout=1', true)
  if (originals.some((s) => !current.some((x) => x.id === s.id && x.grantSignature === s.grantSignature)))
    throw Error('A listing changed. Refresh the catalog.')
  const saved: Saved = {
    projectId,
    artists: stems.map((s) => s.artistName),
    titles: stems.map((s) => s.title),
    account,
    txHash,
    digest,
    order,
    ids: stems.map((s) => s.id),
    recipe,
    brief,
    setup,
    expires: Number(candidate.maxTime),
    state: 'pending',
    created: Date.now(),
  }
  const portable = password ? await backupMix(saved, password) : undefined
  await db.transaction('rw', db.orders, async () => {
    if ((await history(account)).some((s) => s.state === 'pending'))
      throw Error('Resolve the pending checkout before paying again.')
    await db.orders.add(saved)
  })
  if (portable) download('purchase-' + txHash.slice(0, 12) + '.sporder', portable)
  try {
    await broadcast(net, signed)
  } catch {
    /* Only reconcile by hash after this point. */
  }
  return saved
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

async function awaitEvidence(profile: string, txHash: string, signal: AbortSignal, status: (message: string, nextCheck: number) => void) {
  const collector = new ReceiptClient(location.origin)
  let failures = 0
  while (true) {
    signal.throwIfAborted()
    try {
      const job = await collector.status(profile, txHash, signal).catch((error) => {
        if (error instanceof ReceiptError && error.status === 404) return collector.register(profile, txHash, signal)
        throw error
      })
      if (job.state === 'blocked') throw Error('Receipt blocked. Keep the transaction hash for recovery.')
      if (job.state === 'available') return await collector.bundle(profile, txHash, signal)
      failures = 0
      const seconds = Math.max(5, Math.min(120, job.retryAfterSeconds ?? 0))
      status({
        pending_rpc: 'Waiting for Stellar to index the transaction.',
        waiting_archive: 'Waiting for the Stellar archive. This can take a few minutes.',
        assembling: 'Preparing verification evidence.',
      }[job.state], Date.now() + seconds * 1000)
      await pause(seconds, signal)
    } catch (error) {
      signal.throwIfAborted()
      const temporary = error instanceof ReceiptError
        ? error.status === 429 || error.status >= 500
        : error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
      if (!temporary || ++failures > 5) throw error
      const retry = error instanceof ReceiptError ? error.retryAfterSeconds : null
      const seconds = Math.max(5 * 2 ** (failures - 1), Math.min(120, retry ?? 0))
      status('Reconnecting to the receipt service.', Date.now() + seconds * 1000)
      await pause(seconds, signal)
    }
  }
}

export async function collect(saved: Saved, wallet: PayoutWallet, progress: (s: string, step: DeliveryStep, nextCheck?: number) => void,
  signal = new AbortController().signal) {
  const { order, txHash, digest, ids, setup, brief, recipe } = saved
  const profile = order.profile
  const api = profile === previous.epoch ? '/api/v3/history/' : '/api/v3/'
  const { purchase, privateTerms } = order
  if (wallet.account !== purchase.payer || hex(licenseOrderDigest(enc(purchase))) !== digest)
    throw Error('Check the paying wallet and order.')
  if (saved.state === 'failed') throw Error('This checkout failed.')
  let confirmed = saved.state === 'settled'
  while (!confirmed) {
    const attempt = await lookup(order, txHash, digest, signal)
    signal.throwIfAborted()
    if (attempt) {
      if (attempt.stage !== 'confirmed') {
        await db.orders.update(txHash, { state: 'failed' })
        throw Error('Transaction failed.')
      }
      await request('orders', enc({ purchase, txHash, stemIds: ids }), 'POST', api)
      await db.orders.update(txHash, { state: 'settled' })
      confirmed = true
    } else {
      // A catalog record can locate older evidence after RPC expiry. Only the
      // independent verifier may promote such a recovered order to settled.
      const recorded: { order_digest: string; order_id: string; tx_hash: string; ledger: number }[] = await request(
        'orders?payer=' + encodeURIComponent(wallet.account),
        undefined,
        'GET',
        api,
      )
      if (
        !recorded.some(
          (r) =>
            r.tx_hash === txHash && r.order_digest === digest && r.order_id === purchase.orderId && r.ledger > 0,
        )
      ) {
        if (Date.now() / 1000 > saved.expires) {
          const result = await marker(order, digest)
          if (result.state === 'absent' && result.closeTime >= saved.expires) {
            await db.orders.update(txHash, { state: 'failed' })
            throw Error('Checkout expired without payment.')
          }
        }
        const seconds = 5
        progress('Waiting for payment confirmation.', 'receipt', Date.now() + seconds * 1000)
        await pause(seconds, signal)
        continue
      }
      break
    }
  }
  const payment = confirmed ? 'Payment confirmed' : 'Catalog order located'
  progress(
    payment +
      ' · ' +
      purchase.items.filter((i) => BigInt(i.price) > 0n).length +
      ' paid recordings. Checking ledger evidence…',
    'receipt',
  )
  const proof = saved.proof ?? await awaitEvidence(profile, txHash, signal, (message, nextCheck) =>
    progress(payment + '. ' + message + ' Delivery will continue automatically.', 'receipt', nextCheck))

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
    const auth = await authorize(wallet, 'download_original', id)
    signal.throwIfAborted()
    const query = new URLSearchParams({ mode: 'buyer', payer: wallet.account, orderId: purchase.orderId, ...auth })
    const source = await load(id, 'original?' + query, id, api)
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
    const manifest = { schema: 'stemproof/manifest/3', purchase, privateTerms, edition }
    if (!recipe[1]) progress(
      lengths.length + ' originals verified. Sign the lossless edition to bind this arrangement to the receipt.',
      'signature',
    )
    signal.throwIfAborted()
    const editionDigest = hex(arrangementEditionDigest(enc(manifest)))
    const existing = cuts.find(c => c.editionDigest === editionDigest)
    edition.signature = existing?.signature ?? await wallet.signApproval('sign edition', editionDigest)
    signal.throwIfAborted()
    const backup = arrangementSidecar(enc(manifest), packed, proof)
    const ledger = verifyArrangement(wav, backup, enc(brief), setup.policy, setup.validators)
    const evidence = { editionDigest, masterDigest: edition.masterDigest as string, ledger }
    if (label === 'master') {
      await db.orders.update(txHash, { proof, state: 'settled', ...evidence })
    } else if (!existing) {
      const cut = { format: label, recipe, signature: edition.signature, editionDigest, masterDigest: evidence.masterDigest }
      cuts = await db.transaction('rw', db.orders, async () => {
        const row = await db.orders.get(txHash)
        if (!row || row.digest !== saved.digest) throw Error('Reopen the original purchase before saving edits.')
        const next = [...(row.cuts ?? []).filter(c => c.editionDigest !== editionDigest), cut]
        await db.orders.update(txHash, { cuts: next })
        return next
      })
    }
    return {
      wav,
      backup,
      brief: enc(brief),
      ...setup,
      ledger,
      saved: { ...saved, ...evidence, state: 'settled' as const },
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
  for (const item of row.order.purchase.items) {
    const match = rows.find((r) => r.grant.source === item.source && r.grant.payee === item.payee)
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
