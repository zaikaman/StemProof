import { assertStudioOrigin, TESTNET_TRUST } from '../../../../packages/stellar/src/identity'
import { trustSnapshot } from '../receipts/verify'
import seeds from '../../../../fixtures/catalog.json'

import { agreementDigest, verifyStandingGrant } from '@stemproof/generated/stemproof.js'
import type { StandingGrantInput, Purchase, PayoutWallet } from '@stemproof/stellar'
import { CATALOG as ARRANGEMENT, ARRANGEMENT_ASSETS, HISTORICAL_ARRANGEMENT, TESTNET, type arrangementApi } from '../../../../packages/stellar/src/deployment'
import { unhex } from '../keys/keyfile'
import { importMonoFile, type MonoSource } from '../media/import'
import { assetSymbolFor } from './rules'

export type Metadata = {
  grant: StandingGrantInput
  grantSignature: string
  title: string
  artistName: string
  agreement: string
  genre?: string
  bpm?: number | null
  musicalKey?: string | null
  energy?: number | null
  tags?: string[]
  unlistAuthorization?: { nonceId: string, signature: string }
  replacesStemId?: string | null
}
export type Stem = Metadata & {
  id: string
  seeded: boolean
  active?: boolean
  frames: number
  durationSeconds?: number
  createdAt?: string
}
export type StemFilter = {
  slot?: number
  genre?: string
  asset?: 'XLM' | 'USDC'
  bpmMin?: number
  bpmMax?: number
  key?: string
  priceMax?: string
  flags?: number
  payee?: string
  q?: string
  includeInactive?: boolean
}
export type MusicianProfileData = {
  profile: {
    wallet: string
    displayName: string
    bio: string
    genres: string[]
    updatedAt: string | null
  }
  stems: Stem[]
  stats: {
    activeCount: number
    totalSalesCount: number
  }
}

import { MUSICAL_KEYS, normalizeMusicalKey, camelotForKey } from './musicalKeys'
export { MUSICAL_KEYS, normalizeMusicalKey, camelotForKey }
export const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
export const hex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')
export const parts = ['Drums', 'Bass', 'Keys']
export const labels = ['Distribute', 'Source handoff', 'Trim', 'Offset', 'Gain', 'Mute', 'Recut']
export { TESTNET }
export async function requestWithMeta<T = unknown>(
  path: string,
  body?: BodyInit,
  method = 'POST',
  api = '/api/v2/',
): Promise<{ data: T; totalCount: number | null; hasMore: boolean | null }> {
  const response = await fetch(api + path, {
    ...(body ? { method, body } : {}),
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
  })
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json'))
    throw Error(
      response.status === 403
        ? 'Wallet authorization failed. Check the connected account and sign again.'
        : response.status === 400
        ? 'Check the submitted details and try again.'
        : response.status === 413
        ? path === 'reviews' ? 'Review too large. Choose a smaller WAV or fewer versions.' : 'Upload exceeds 24 MiB.'
        : response.status === 409
        ? path === 'permissions' ? 'This request is pending or has already been answered. Refresh requests to check.' : path === 'sync/open' ? 'This account has a passphrase-protected copy. It has been preserved and needs recovery.' : 'This record already exists or settlement is pending.'
        : 'Catalog unavailable. Check your connection and retry.',
    )
  const rawTotal = response.headers.get('X-Total-Count')
  const parsedTotal = rawTotal !== null && /^\d+$/.test(rawTotal) ? Number(rawTotal) : null
  const rawMore = response.headers.get('X-Has-More')
  const hasMore = rawMore === '1' ? true : rawMore === '0' ? false : null
  return { data: await response.json() as T, totalCount: parsedTotal, hasMore }
}
export async function request<T = unknown>(path: string, body?: BodyInit, method = 'POST', api = '/api/v2/'): Promise<T> {
  return (await requestWithMeta<T>(path, body, method, api)).data
}
type Capabilities = {
  network: string
  networkId: string
  nativeSac: string
  profile: string
  checkout: string
  deploymentWasmHash: string
}
let stemsCache: { at: number; promise: Promise<Stem[]> } | undefined
const STEMS_TTL_MS = 15_000
const audioCache = new Map<string, Promise<MonoSource>>()
const MAX_AUDIO_CACHE = 12

async function previewStems(): Promise<Stem[]> {
  return Promise.all(
    seeds.map(async (s) => {
      const { pcm } = await (await import('../demo/Fixtures')).checkedFile(s.audio, new AbortController().signal)
      const frames = pcm!.length
      return {
        ...s,
        seeded: true,
        active: true,
        id: s.grantSignature,
        frames,
        durationSeconds: Number((frames / 48000).toFixed(2)),
      }
    }),
  )
}

export function filterStemsLocally(stems: readonly Stem[], filter: StemFilter): Stem[] {
  const needle = filter.q?.trim().toLowerCase() ?? ''
  const keyTarget = filter.key ? (normalizeMusicalKey(filter.key) ?? filter.key).toLowerCase() : ''
  const includeInactive = Boolean(filter.includeInactive && filter.payee)
  return stems.filter((stem) => {
    if (!includeInactive && stem.active === false) return false
    if (filter.slot !== undefined && stem.grant.slot !== filter.slot) return false
    if (filter.genre && (stem.genre ?? 'Electronic').toLowerCase() !== filter.genre.trim().toLowerCase()) return false
    if (filter.asset && assetSymbolFor(stem.grant) !== filter.asset) return false
    if (filter.bpmMin !== undefined && (stem.bpm === null || stem.bpm === undefined || stem.bpm < filter.bpmMin))
      return false
    if (filter.bpmMax !== undefined && (stem.bpm === null || stem.bpm === undefined || stem.bpm > filter.bpmMax))
      return false
    if (keyTarget && (stem.musicalKey ?? '').toLowerCase() !== keyTarget) return false
    if (filter.priceMax !== undefined && BigInt(stem.grant.minPrice) > BigInt(filter.priceMax)) return false
    if (filter.flags !== undefined && (stem.grant.allowedFlags & filter.flags) !== filter.flags) return false
    if (filter.payee && stem.grant.payee !== filter.payee) return false
    if (needle) {
      const hay = [stem.title, stem.artistName, ...(stem.tags ?? [])].join(' ').toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  })
}

async function resolveCapabilities(): Promise<Capabilities | null> {
  if (location.protocol === 'file:') return null
  const caps = await fetchCapabilities()
  if (!caps) return null
  if (
    caps.network !== TESTNET.network || caps.networkId !== TESTNET.networkId || caps.nativeSac !== TESTNET.nativeSac ||
    caps.profile !== TESTNET.epoch ||
    caps.checkout !== TESTNET.checkout ||
    caps.deploymentWasmHash !== TESTNET.deploymentWasmHash
  )
    throw Error('Testnet deployment mismatch.')
  return caps
}

export async function searchStems(filter: StemFilter = {}): Promise<Stem[]> {
  const params = new URLSearchParams()
  if (filter.slot !== undefined) params.set('slot', String(filter.slot))
  if (filter.genre?.trim()) params.set('genre', filter.genre.trim())
  if (filter.bpmMin !== undefined) params.set('bpmMin', String(filter.bpmMin))
  if (filter.bpmMax !== undefined) params.set('bpmMax', String(filter.bpmMax))
  if (filter.key?.trim()) params.set('key', filter.key.trim())
  if (filter.priceMax !== undefined) params.set('priceMax', filter.priceMax)
  if (filter.flags !== undefined && filter.flags > 0) params.set('flags', String(filter.flags))
  if (filter.payee?.trim()) params.set('payee', filter.payee.trim())
  if (filter.q?.trim()) params.set('q', filter.q.trim())
  if (filter.includeInactive && filter.payee?.trim()) params.set('includeInactive', '1')

  if (![...params.keys()].length) {
    return list()
  }
  const caps = await resolveCapabilities()
  if (!caps) {
    return filterStemsLocally(await previewStems(), filter)
  }
  return request<Stem[]>('stems?' + params.toString())
}

export async function getMusicianProfile(walletAddress: string): Promise<MusicianProfileData> {
  const caps = await resolveCapabilities()
  if (!caps) {
    const matching = (await previewStems()).filter((s) => s.grant.payee === walletAddress)
    if (!matching.length) throw Error('Musician profile not found.')
    return {
      profile: {
        wallet: walletAddress,
        displayName: matching[0]!.artistName,
        bio: '',
        genres: Array.from(new Set(matching.map((s) => s.genre ?? 'Electronic'))),
        updatedAt: null,
      },
      stems: matching,
      stats: {
        activeCount: matching.length,
        totalSalesCount: 0,
      },
    }
  }
  const response = await fetch('/api/v2/musicians/' + encodeURIComponent(walletAddress), {
    redirect: 'error',
    credentials: 'omit',
  })
  if (response.status === 404) throw Error('Musician profile not found.')
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json'))
    throw Error('Catalog unavailable. Check your connection and retry.')
  return response.json() as Promise<MusicianProfileData>
}

export type Listing = Stem & {
  salesCount: number
  earnedStroops: string
  earnedByAsset?: { XLM: string; USDC: string }
}
export type BestSeller = Listing & { asset?: 'XLM' | 'USDC' }
export type MusicianProfile = Pick<MusicianProfileData['profile'], 'displayName' | 'bio' | 'genres'>
export type Dashboard = {
  wallet: string
  profile: MusicianProfileData['profile']
  listings: Listing[]
  bestSellers: BestSeller[]
  bestSellersByAsset?: { XLM: BestSeller[]; USDC: BestSeller[] }
  totalEarnedStroops: string
  totalsByAsset?: { XLM: string; USDC: string }
  totalSalesCount: number
  sales: {
    orderId: string, txHash: string, ledger: number, stemId: string, stemTitle: string,
    priceStroops: string, buyerWallet: string, createdAt: string,
    asset?: string, payeeMuxId?: string | null,
  }[]
}

export async function getDashboard(account: string, multi = false): Promise<Dashboard> {
  if (!await resolveCapabilities()) {
    // A local preview may have started before the API. Retry must probe the proxy again.
    stemsCache = undefined
    if (['localhost', '127.0.0.1'].includes(location.hostname))
      throw Error('Local catalog unavailable. Restart pnpm dev, then retry.')
    throw Error('Connect to the Testnet catalog to load your dashboard.')
  }
  const api = multi ? '/api/v3/' : '/api/v2/'
  const response = await fetch(api + 'musicians/' + encodeURIComponent(account) + '/dashboard', {
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
  })
  if (response.status === 400) {
    const payload = await response.json().catch(() => null) as { error?: unknown } | null
    const message =
      typeof payload?.error === 'string' && payload.error.trim() && payload.error !== 'Invalid input'
        ? payload.error
        : 'Invalid wallet address. Expected a Stellar public key (G...).'
    throw Error(message)
  }
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json'))
    throw Error(
      response.status === 403
        ? 'Wallet authorization failed. Check the connected account and sign again.'
        : 'Catalog unavailable. Check your connection and retry.',
    )
  return response.json() as Promise<Dashboard>
}

export const EMPTY_PAYLOAD_DIGEST = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

export type AuthorizeOptions = {
  api?: '/api/v4/compliance/' | '/api/v4/' | '/api/v2/' | ReturnType<typeof arrangementApi>
  apiOrigin?: string
  deployment?: Pick<import('@stemproof/stellar').Profile, 'networkId' | 'epoch'>
  payloadDigest?: string
}

export function uploadApiOrigin(): string {
  if (typeof document === 'undefined') return ''
  const raw = document.querySelector('meta[name="stemproof-api-origin"]')?.getAttribute('content')?.trim()
  if (!raw) return ''
  const parsed = URL.parse(raw)
  if (!parsed || parsed.protocol !== 'https:' || parsed.origin !== raw) return ''
  if (typeof location !== 'undefined' && parsed.origin === location.origin) return ''
  return parsed.origin
}

export async function authorize(
  wallet: PayoutWallet,
  action: 'zk_proof'|'view_key'|'share_view_key'|'list_intents'|'checkout_intent'|'license_request'|'license_inbox'|'license_reply'|'list_reports'|'review_reports'|'close_report'|'sync_workspace' | 'report_recording' | 'create_review' | 'list_reviews' | 'revoke_review' | 'unlist_stem' | 'update_profile' | 'download_original' | 'register_pq_key' | 'register_smart_account' | 'add_delegate' | 'revoke_delegate' | 'agent_read',
  resourceId: string,
  options: AuthorizeOptions = {},
) {
  const api = options.api ?? (options.deployment && options.deployment.epoch === ARRANGEMENT_ASSETS.epoch ? '/api/v4/assets/' : options.deployment && options.deployment.epoch !== TESTNET.epoch ? '/api/v3/' : '/api/v2/')
  const apiBase = options.apiOrigin ? options.apiOrigin + api : api
  const deployment =
    options.deployment ??
    (api === '/api/v4/assets/' ? ARRANGEMENT_ASSETS : api === '/api/v3/history/' ? HISTORICAL_ARRANGEMENT : api === '/api/v3/' ? ARRANGEMENT : TESTNET)
  const payloadDigest = options.payloadDigest ?? EMPTY_PAYLOAD_DIGEST
  const origin = location.origin
  const { nonceId, nonce, expiresAt, challengeText } = await request<{
    nonceId: unknown
    nonce: unknown
    expiresAt: unknown
    challengeText: unknown
  }>(
    'auth/nonce',
    enc({
      wallet: wallet.account,
      action,
      resourceId,
      payloadDigest,
      deploymentEpoch: deployment.epoch,
    }),
    'POST',
    apiBase,
  )
  if (
    typeof nonceId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(nonceId) ||
    typeof nonce !== 'string' ||
    !/^[a-f0-9]{64}$/.test(nonce) ||
    typeof expiresAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(expiresAt) ||
    Date.parse(expiresAt) <= Date.now()
  ) {
    throw Error('Invalid wallet challenge.')
  }
  const expected = [
    'StemProof: authorize v2',
    'origin=' + origin,
    'network=' + deployment.networkId,
    'epoch=' + deployment.epoch,
    'wallet=' + wallet.account,
    'action=' + action,
    'resource=' + resourceId,
    'payload=' + payloadDigest,
    'nonceId=' + nonceId,
    'nonce=' + nonce,
    'expiresAt=' + expiresAt,
  ].join('\n')
  if (challengeText !== expected) throw Error('Invalid wallet challenge.')
  return { nonceId, signature: await wallet.signMessage(expected) }
}

export const authorizeUnlist = (wallet: PayoutWallet, id: string, options?: AuthorizeOptions) =>
  authorize(wallet, 'unlist_stem', id, options)

export async function unlistStem(wallet: PayoutWallet, id: string, multi = false): Promise<void> {
  const api = multi ? '/api/v3/' : '/api/v2/'
  const deployment = multi ? ARRANGEMENT : TESTNET
  const proof = await authorizeUnlist(wallet, id, { api, deployment })
  await request('stems/' + encodeURIComponent(id) + '/unlist', enc({ wallet: wallet.account, ...proof }), 'POST', api)
  stemsCache = undefined
}

export async function updateMusicianProfile(wallet: PayoutWallet, profile: MusicianProfile): Promise<void> {
  const proof = await authorize(wallet, 'update_profile', wallet.account)
  await request('musicians/' + wallet.account, enc({ ...profile, ...proof }), 'PUT')
}

export async function assertListed(stems: Stem[]) {
  const current = await request<Stem[]>('stems?checkout=1')
  const missing = stems.find(s => !current.some(row => row.id === s.id && row.grantSignature === s.grantSignature))
  if (missing) throw Error(missing.title + ' is no longer listed. Choose another ' + parts[missing.grant.slot] + ' recording.')
}

async function fetchCapabilities(): Promise<Capabilities | null> {
  const response = await fetch('/api/v2/capabilities', { cache: 'no-store', credentials: 'omit', redirect: 'error' })
  if (
    (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) &&
    ['localhost', '127.0.0.1'].includes(location.hostname)
  )
    return null
  if (!response.ok) throw Error('Catalog unavailable.')
  return response.json()
}

export async function list(force = false): Promise<Stem[]> {
  if (location.protocol === 'file:') return previewStems()
  if (force) stemsCache = undefined
  if (!await resolveCapabilities()) return previewStems()
  const now = Date.now()
  if (!stemsCache || now - stemsCache.at > STEMS_TTL_MS) {
    const pending = request<Stem[]>('stems')
    pending.catch(() => {
      if (stemsCache?.promise === pending) stemsCache = undefined
    })
    stemsCache = { at: now, promise: pending }
  }
  return stemsCache.promise
}

type OriginalAccess =
  | { mode: 'publisher'; wallet: string; nonceId: string; signature: string }
  | { mode: 'buyer'; payer: string; orderId: string; nonceId: string; signature: string }

async function loadAudio(stem: Stem, access?: OriginalAccess, signal?: AbortSignal): Promise<MonoSource> {
  const g = stem.grant
  if (
    g.networkId !== TESTNET.networkId ||
    g.checkout !== TESTNET.checkout ||
    g.nativeSac !== TESTNET.nativeSac ||
    hex(agreementDigest(stem.agreement)) !== g.agreementDigest ||
    !verifyStandingGrant(enc(g), unhex(stem.grantSignature))
  )
    throw Error('Invalid standing grant.')
  if (!access && stem.id === stem.grantSignature && (location.protocol === 'file:' || !await resolveCapabilities())) {
    const seed = seeds.find((s) => s.grantSignature === stem.grantSignature)
    const { file } = await (await import('../demo/Fixtures')).checkedFile(
      seed?.audio ?? 'audio/' + parts[g.slot]!.toLowerCase() + '.wav',
      new AbortController().signal,
    )
    return importMonoFile(new File([file], stem.title + '.wav', { type: 'audio/wav' }), g.source)
  }
  // Bind the browser cache to the signed source and keep signature-bearing requests out of URL query strings.
  const path = access ? '/original' : '/preview?source=' + encodeURIComponent(g.source)
  const r = await fetch('/api/v2/stems/' + encodeURIComponent(stem.id) + path, {
    ...(access
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(access) }
      : {}),
    redirect: 'error', credentials: 'omit', cache: access ? 'no-store' : 'default', signal: signal ?? null,
  })
  if (!r.ok) throw Error(access ? 'Could not unlock the original. Reconnect the paying wallet and retry.' : 'Recording unavailable.')
  const recording = await importMonoFile(
    new File([await r.blob()], stem.title + '.wav', { type: 'audio/wav' }),
    access ? g.source : undefined,
  )
  if (recording.frames !== stem.frames) throw Error('Recording length mismatch.')
  return recording
}

export async function publisherOriginal(stem: Stem, wallet: PayoutWallet) {
  if (stem.grant.payee !== wallet.account) throw Error('Reconnect the publishing wallet.')
  const proof = await authorize(wallet, 'download_original', stem.id)
  return loadAudio(stem, { mode: 'publisher', wallet: wallet.account, ...proof })
}

export async function originals(stems: Stem[], purchase: Purchase, wallet: PayoutWallet, signal: AbortSignal) {
  if (wallet.account !== purchase.payer || stems.length !== 3) throw Error('Reconnect the paying wallet.')
  const verified: MonoSource[] = []
  // Serialize wallet prompts. No original enters the shared audition cache.
  for (const [slot, stem] of stems.entries()) {
    signal.throwIfAborted()
    const item = purchase.items[slot]
    if (!item || item.source !== stem.grant.source || item.grantSignature !== stem.grantSignature)
      throw Error('Recording does not match the settled license.')
    const proof = await authorize(wallet, 'download_original', stem.id)
    verified.push(await loadAudio(stem, { mode: 'buyer', payer: wallet.account, orderId: purchase.orderId, ...proof }, signal))
  }
  return verified
}

export function audio(stem: Stem): Promise<MonoSource> {
  const key = `${stem.id}:${stem.grant.source}:${stem.frames}`
  const hit = audioCache.get(key)
  if (hit) {
    audioCache.delete(key)
    audioCache.set(key, hit)
    return hit
  }
  const pending = loadAudio(stem).catch((err) => {
    audioCache.delete(key)
    throw err
  })
  audioCache.set(key, pending)
  if (audioCache.size > MAX_AUDIO_CACHE) {
    const oldest = audioCache.keys().next().value
    if (oldest !== undefined) audioCache.delete(oldest)
  }
  return pending
}

export type TrustSetup = {
  policy: Uint8Array<ArrayBuffer>
  validators: Uint8Array<ArrayBuffer>
  snapshot?: import('@stemproof/stellar').TrustSnapshot
}

export async function trust(deployment: import('@stemproof/stellar').Profile): Promise<TrustSetup> {
  assertStudioOrigin(location.origin)
  const { assertActive, checkNetwork, rpcServer } = await import('@stemproof/stellar')
  assertActive(deployment)
  const api = deployment.epoch === ARRANGEMENT_ASSETS.epoch ? '/api/v4/assets/' : deployment.family === 'arrangement' ? '/api/v3/' : '/api/v2/'
  const [{ policy, validators }, head] = await Promise.all([
    request<{ policy: { lastLedger: number; signers?: unknown[] }; validators: string }>('trust', undefined, 'GET', api),
    checkNetwork(rpcServer(deployment), deployment),
  ])
  if (
    policy.lastLedger <= head ||
    policy.lastLedger > head + TESTNET_TRUST.ledgerWindow + 64 ||
    policy.signers?.length
  )
    throw Error('Deployment mismatch.')
  const bytes = enc(policy),
    nodes = new TextEncoder().encode(validators)
  const setup = { policy: bytes, validators: nodes }
  return { ...setup, snapshot: trustSnapshot(deployment, setup) }
}
export async function publish(meta: Metadata, wav: Uint8Array<ArrayBuffer>) {
  const data = new FormData()
  data.set('metadata', JSON.stringify(meta))
  data.set('audio', new Blob([wav], { type: 'audio/wav' }), 'stem.wav')
  const apiOrigin = uploadApiOrigin()
  const result = await request<{ id: string }>('stems', data, 'POST', apiOrigin ? apiOrigin + '/api/v2/' : '/api/v2/')
  stemsCache = undefined
  return result.id
}
export class OrderMaterializeError extends Error {
  constructor(
    readonly kind: 'conflict' | 'unconfirmed' | 'invalid' | 'unavailable',
    message: string,
  ) {
    super(message)
  }
}

export async function recordOrder(
  purchase: Purchase,
  txHash: string,
  stemIds: string[],
  api = '/api/v2/',
): Promise<{ txHash: string; ledger: number }> {
  const response = await fetch(api + 'orders', {
    method: 'POST',
    body: enc({ purchase, txHash, stemIds }),
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
  })
  if (response.ok && response.headers.get('Content-Type')?.includes('application/json')) {
    return (await response.json()) as { txHash: string; ledger: number }
  }
  const payload = await response.json().catch(() => null) as { error?: string } | null
  if (response.status === 409) {
    if (payload?.error === 'Order conflict') {
      throw new OrderMaterializeError('conflict', 'Order conflict: this order or transaction hash belongs to another purchase.')
    }
    if (payload?.error === 'Transaction failed') {
      throw new OrderMaterializeError('invalid', 'Transaction failed.')
    }
    throw new OrderMaterializeError('unconfirmed', payload?.error ?? 'Settlement unconfirmed.')
  }
  if (response.status === 400) {
    throw new OrderMaterializeError('invalid', payload?.error ?? 'Invalid order.')
  }
  throw new OrderMaterializeError('unavailable', 'Catalog unavailable. Check your connection and retry.')
}

export async function recoverOrderWithProof(
  purchase: Purchase,
  txHash: string,
  stemIds: string[],
  proof: Uint8Array,
  api = '/api/v2/',
): Promise<{ txHash: string; ledger: number }> {
  const form = new FormData()
  form.set('metadata', JSON.stringify({ purchase, txHash, stemIds }))
  form.set('proof', new Blob([new Uint8Array(proof)], { type: 'application/json' }), 'proof.json')
  const response = await fetch(api + 'orders/recover', {
    method: 'POST',
    body: form,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
  })
  if (response.ok && response.headers.get('Content-Type')?.includes('application/json')) {
    return (await response.json()) as { txHash: string; ledger: number }
  }
  const payload = await response.json().catch(() => null) as { error?: string } | null
  if (response.status === 409) {
    if (payload?.error === 'Order conflict') {
      throw new OrderMaterializeError('conflict', 'Order conflict: this order or transaction hash belongs to another purchase.')
    }
    throw new OrderMaterializeError('invalid', payload?.error ?? 'Recovery proof was rejected.')
  }
  if (response.status === 400 || response.status === 413) {
    throw new OrderMaterializeError('invalid', payload?.error ?? 'Invalid recovery proof.')
  }
  throw new OrderMaterializeError('unavailable', 'Catalog unavailable. Check your connection and retry.')
}

export const record = (purchase: Purchase, txHash: string, stemIds: string[]) =>
  request('orders', enc({ purchase, txHash, stemIds }))
export const history = (payer: string): Promise<{ tx_hash: string; ledger: number }[]> =>
  request<{ tx_hash: string; ledger: number }[]>('orders?payer=' + encodeURIComponent(payer))
export function download(name: string, data: Uint8Array | Blob | ArrayBuffer) {
  const a = document.createElement('a')
  const part = data instanceof Blob ? data : data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data)
  a.href = URL.createObjectURL(new Blob([part]))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
export const utc = (time: number) => new Date(time).toISOString().slice(0, 16)
export const seconds = (v: string) => String(Date.parse(v + 'Z') / 1000)
export {
  isSelfOwned,
  isPreviewOnly,
  effectivePriceStroops,
  pricingSummary,
  selectionWarnings,
  type PricingSummary,
} from './rules'
export const issue = (e: unknown) =>
  e instanceof Error ? e.message : 'Could not validate the signed evidence.'

import type { ProducerReview, ReviewLink } from '@stemproof/ui'
export { fetchReview, postComment, submitDecision } from '@stemproof/ui'

type ShareInput = {
  multitrack?:boolean
  projectTitle: string
  campaignLabel: string
  previewAllowed?:boolean
  expiresInHours: number
  versions: { sourceProject?: string; sourceVersion?: string; draftDigest?: string; versionNumber: number; label: string; notes: string; recipeHex: string; durationSeconds: number; wav: Blob }[]
  delivery?: { file: File; orderId: string; orderDigest: string; txHash: string; briefJson: string; reviewKitJson: string; deliveryIndex: number }
}

type ReviewUploadSession = {
  uploadId: string
  uploadToken: string
  partSize: number
  multipart: boolean
  expiresAt: string
}

const REVIEW_UPLOAD_CONCURRENCY = 4
const REVIEW_RETRY_DELAYS_MS = [300, 900]

function reviewUploadError(status: number): Error {
  return Error(
    status === 403
      ? 'Wallet authorization failed. Check the connected account and sign again.'
      : status === 400
      ? 'Check the submitted details and try again.'
      : status === 413
      ? 'Review too large. Choose a smaller WAV or fewer versions.'
      : status === 409
      ? 'This upload is already in progress. Retry in a moment.'
      : status === 410
      ? 'This upload expired. Create the link again.'
      : 'Catalog unavailable. Check your connection and retry.',
  )
}

async function fetchReviewWithRetry(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        cache: 'no-store',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
      if (
        !response.ok &&
        [429, 502, 503, 504].includes(response.status) &&
        attempt < REVIEW_RETRY_DELAYS_MS.length
      ) {
        await new Promise((resolve) => setTimeout(resolve, REVIEW_RETRY_DELAYS_MS[attempt]!))
        continue
      }
      return response
    } catch (error) {
      if (attempt >= REVIEW_RETRY_DELAYS_MS.length) throw error
      await new Promise((resolve) => setTimeout(resolve, REVIEW_RETRY_DELAYS_MS[attempt]!))
    }
  }
}

export async function createReviewLink(wallet: PayoutWallet, input: ShareInput): Promise<ReviewLink> {
  const { versions, delivery, ...fields } = input
  const { file, ...license } = delivery ?? { file: undefined }
  const descriptors = versions.map(({ wav: _wav, ...version }) => version)
  const apiOrigin = uploadApiOrigin()
  const base = apiOrigin + '/api/v2/'
  const proof = await authorize(wallet, 'create_review', wallet.account, apiOrigin ? { apiOrigin } : {})
  const session = await request<ReviewUploadSession>(
    'reviews/uploads',
    enc({
      ...fields,
      versions: descriptors,
      deliverableAllowed: !!file,
      ...license,
      wallet: wallet.account,
      ...proof,
    }),
    'POST',
    base,
  )
  const uploadBase = base + 'reviews/uploads/' + encodeURIComponent(session.uploadId)
  const authHeader = { Authorization: 'Bearer ' + session.uploadToken }
  const files: { slot: string; blob: Blob }[] = versions.map(({ wav }, i) => ({ slot: 'v' + i, blob: wav }))
  if (file) files.push({ slot: 'deliverable', blob: file })

  try {
    const multipartFiles: { slot: string; blob: Blob; partCount: number }[] = []
    const singleFiles: { slot: string; blob: Blob }[] = []
    for (const item of files) {
      if (session.multipart && item.blob.size > session.partSize) {
        multipartFiles.push({
          ...item,
          partCount: Math.ceil(item.blob.size / session.partSize),
        })
      } else {
        singleFiles.push(item)
      }
    }

    await Promise.all(
      multipartFiles.map(async ({ slot }) => {
        const res = await fetch(uploadBase + '/files/' + slot + '/multipart', {
          method: 'POST',
          headers: authHeader,
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        })
        if (!res.ok) throw reviewUploadError(res.status)
      }),
    )

    const tasks: (() => Promise<void>)[] = []
    for (const { slot, blob } of singleFiles) {
      tasks.push(async () => {
        const res = await fetchReviewWithRetry(uploadBase + '/files/' + slot, {
          method: 'PUT',
          headers: { ...authHeader, 'Content-Type': 'application/octet-stream' },
          body: blob,
        })
        if (!res.ok) throw reviewUploadError(res.status)
      })
    }
    for (const { slot, blob, partCount } of multipartFiles) {
      for (let i = 0; i < partCount; i++) {
        const partNumber = i + 1
        const start = i * session.partSize
        const chunk = blob.slice(start, Math.min(blob.size, start + session.partSize))
        tasks.push(async () => {
          const res = await fetchReviewWithRetry(uploadBase + '/files/' + slot + '/parts/' + partNumber, {
            method: 'PUT',
            headers: { ...authHeader, 'Content-Type': 'application/octet-stream' },
            body: chunk,
          })
          if (!res.ok) throw reviewUploadError(res.status)
        })
      }
    }

    let nextIndex = 0
    let firstError: unknown
    const worker = async () => {
      while (!firstError) {
        const idx = nextIndex++
        if (idx >= tasks.length) return
        try {
          await tasks[idx]!()
        } catch (error) {
          firstError ??= error
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(REVIEW_UPLOAD_CONCURRENCY, tasks.length) }, worker))
    if (firstError) throw firstError

    await Promise.all(
      multipartFiles.map(async ({ slot }) => {
        const res = await fetch(uploadBase + '/files/' + slot + '/complete', {
          method: 'POST',
          headers: authHeader,
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        })
        if (!res.ok) throw reviewUploadError(res.status)
      }),
    )

    const committed = await fetch(uploadBase + '/commit', {
      method: 'POST',
      headers: authHeader,
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    if (!committed.ok || !committed.headers.get('Content-Type')?.includes('application/json'))
      throw reviewUploadError(committed.status)
    return await committed.json() as ReviewLink
  } catch (error) {
    void fetch(uploadBase, {
      method: 'DELETE',
      headers: authHeader,
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    }).catch(() => {})
    throw error
  }
}
export async function listProducerReviews(wallet: PayoutWallet): Promise<ProducerReview[]> {
  const proof = await authorize(wallet, 'list_reviews', wallet.account)
  return request<ProducerReview[]>('reviews/list', enc({ wallet: wallet.account, ...proof }), 'POST')
}
export async function revokeReviewLink(wallet: PayoutWallet, id: string): Promise<{ revoked: true }> {
  const proof = await authorize(wallet, 'revoke_review', id)
  return request<{ revoked: true }>('reviews/' + id + '/revoke', enc({ wallet: wallet.account, ...proof }))
}
