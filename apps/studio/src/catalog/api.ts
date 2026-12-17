import fixturePolicy from '../../../../fixtures/trust/policy.json'
import seeds from '../../../../fixtures/catalog.json'
import { checkedFile } from '../demo/Fixtures'
import { agreementDigest, verifyStandingGrant, validatePolicy } from '@stemproof/generated/stemproof.js'
import type { StandingGrantInput, Purchase } from '@stemproof/stellar'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { unhex } from '../keys/keyfile'
import { importMonoFile, type MonoSource } from '../media/import'

export type Metadata = {
  grant: StandingGrantInput
  grantSignature: string
  title: string
  artistName: string
  agreement: string
}
export type Stem = Metadata & { id: string; seeded: boolean; frames: number }
export const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
export const hex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')
export const parts = ['Drums', 'Bass', 'Keys']
export const labels = ['Distribute', 'Source handoff', 'Trim', 'Offset', 'Gain', 'Mute', 'Recut']
export { TESTNET }
async function request(path: string, body?: BodyInit) {
  const response = await fetch('/api/v2/' + path, {
    ...(body ? { method: 'POST', body } : {}),
    redirect: 'error',
    credentials: 'omit',
  })
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json'))
    throw Error(
      response.status === 409
        ? 'This record already exists or settlement is pending.'
        : 'Catalog unavailable. Check your connection and retry.',
    )
  return response.json()
}
type Capabilities = {
  profile: string
  checkout: string
  deploymentWasmHash: string
}
let capsPromise: Promise<Capabilities | null> | undefined
let stemsCache: { at: number; promise: Promise<Stem[]> } | undefined
const STEMS_TTL_MS = 15_000
const audioCache = new Map<string, Promise<MonoSource>>()
const MAX_AUDIO_CACHE = 12

async function previewStems(): Promise<Stem[]> {
  return Promise.all(
    seeds.map(async (s) => {
      const { pcm } = await checkedFile(
        'audio/' + parts[s.grant.slot]!.toLowerCase() + '.wav',
        new AbortController().signal,
      )
      return { ...s, seeded: true, id: s.grantSignature, frames: pcm!.length }
    }),
  )
}

async function fetchCapabilities(): Promise<Capabilities | null> {
  const response = await fetch('/api/v2/capabilities', { credentials: 'omit', redirect: 'error' })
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
  if (force) {
    capsPromise = undefined
    stemsCache = undefined
  }
  if (!capsPromise) {
    capsPromise = fetchCapabilities().catch((err) => {
      capsPromise = undefined
      throw err
    })
  }
  const now = Date.now()
  if (!stemsCache || now - stemsCache.at > STEMS_TTL_MS) {
    const pending = request('stems') as Promise<Stem[]>
    pending.catch(() => {
      if (stemsCache?.promise === pending) stemsCache = undefined
    })
    stemsCache = { at: now, promise: pending }
  }
  const stemsPromise = stemsCache.promise
  const caps = await capsPromise
  if (!caps) {
    void stemsPromise.catch(() => {})
    return previewStems()
  }
  if (
    caps.profile !== TESTNET.epoch ||
    caps.checkout !== TESTNET.checkout ||
    caps.deploymentWasmHash !== TESTNET.deploymentWasmHash
  )
    throw Error('Testnet deployment mismatch.')
  return stemsPromise
}

async function loadAudio(stem: Stem): Promise<MonoSource> {
  const g = stem.grant
  if (
    g.networkId !== TESTNET.networkId ||
    g.checkout !== TESTNET.checkout ||
    g.nativeSac !== TESTNET.nativeSac ||
    hex(agreementDigest(stem.agreement)) !== g.agreementDigest ||
    !verifyStandingGrant(enc(g), unhex(stem.grantSignature))
  )
    throw Error('Invalid standing grant.')
  if (stem.id === stem.grantSignature) {
    const { file } = await checkedFile(
      'audio/' + parts[g.slot]!.toLowerCase() + '.wav',
      new AbortController().signal,
    )
    return importMonoFile(new File([file], stem.title + '.wav', { type: 'audio/wav' }), g.source)
  }
  const r = await fetch('/api/v2/stems/' + encodeURIComponent(stem.id) + '/audio', { redirect: 'error' })
  if (!r.ok) throw Error('Recording unavailable.')
  const recording = await importMonoFile(
    new File([await r.blob()], stem.title + '.wav', { type: 'audio/wav' }),
    g.source,
  )
  if (recording.frames !== stem.frames) throw Error('Recording length mismatch.')
  return recording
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

export async function trust() {
  const { checkNetwork, rpcServer } = await import('@stemproof/stellar')
  const [{ policy, validators }, head] = await Promise.all([
    request('trust'),
    checkNetwork(rpcServer(TESTNET), TESTNET),
  ])
  if (
    policy.validatorFileSha256 !== fixturePolicy.validatorFileSha256 ||
    policy.networkPassphrase !== TESTNET.networkPassphrase ||
    policy.nativeSac !== TESTNET.nativeSac ||
    policy.epoch !== TESTNET.epoch ||
    policy.checkout !== TESTNET.checkout ||
    policy.deploymentWasmHash !== TESTNET.deploymentWasmHash ||
    policy.lastLedger <= head ||
    policy.lastLedger > head + (fixturePolicy.lastLedger - fixturePolicy.firstLedger) + 64 ||
    policy.signers?.length ||
    policy.firstLedger !== TESTNET.firstLedger
  )
    throw Error('Deployment mismatch.')
  const bytes = enc(policy),
    nodes = new TextEncoder().encode(validators)
  validatePolicy(bytes, nodes)
  return { policy: bytes, validators: nodes }
}
export async function publish(meta: Metadata, wav: Uint8Array<ArrayBuffer>) {
  const data = new FormData()
  data.set('metadata', JSON.stringify(meta))
  data.set('audio', new Blob([wav], { type: 'audio/wav' }), 'stem.wav')
  const result = await request('stems', data)
  stemsCache = undefined
  return result.id as string
}
export const record = (purchase: Purchase, txHash: string, stemIds: string[]) =>
  request('orders', enc({ purchase, txHash, stemIds }))
export const history = (payer: string): Promise<{ tx_hash: string; ledger: number }[]> =>
  request('orders?payer=' + encodeURIComponent(payer))
export function download(name: string, data: Uint8Array) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([new Uint8Array(data)]))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
export const utc = (time: number) => new Date(time).toISOString().slice(0, 16)
export const seconds = (v: string) => String(Date.parse(v + 'Z') / 1000)
export {
  isSelfOwned,
  effectivePriceStroops,
  pricingSummary,
  selectionWarnings,
  type PricingSummary,
} from './rules'
export const issue = (e: unknown) =>
  e instanceof Error ? e.message : 'Could not validate the signed evidence.'
