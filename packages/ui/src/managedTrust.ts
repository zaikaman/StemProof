import { TESTNET_IDENTITY, LEGACY_TESTNET_IDENTITY } from '../../stellar/src/identity.ts'
import { readReviewKit, reviewKit } from './reviewKit.ts'

export type Root = { issuer: string; publicKey: string }
export type Scope = { space: string; project: string }
export type Payload = Scope & {
  version: 1
  network: 'testnet'
  id: string
  revision: number
  issuer: string
  issuedAt: number
  asOf: number
  expires: number
  enrollment?: 'account'
  brief?: string
  policy: string
  validators: string
  revocations: { bindingId: string; effectiveAt: number; reasonCode: string }[]
}
export type Packet = { payload: Payload; signature: string }
const CLOCK_SKEW_MS = 60_000
const encode = (s: string) => new TextEncoder().encode(s)
function requireValid(condition: unknown): asserts condition {
  if (!condition) throw Error('Review required. Check the independent authority, dates and signed package.')
}
// Only JSON strings, safe integers, arrays and records enter the signed format.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(obj)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
        .join(',') +
      '}'
    )
  }
  requireValid(typeof value === 'string' || Number.isSafeInteger(value) || value === null)
  return JSON.stringify(value)
}
export function proofBytes(domain: 'subject' | 'key' | 'payout', statement: unknown) {
  return encode('stemproof/enrollment/1/' + domain + '\n' + canonical(statement))
}
function hex(s: string, length: number) {
  requireValid(typeof s === 'string' && s.length === length * 2 && /^[0-9a-f]+$/.test(s))
  return Uint8Array.from(s.match(/../g)!, (v) => parseInt(v, 16))
}
export async function verifyPacket(packet: Packet, roots: Root[]) {
  const { payload: p, signature } = packet
  const root = roots.find((r) => r.issuer === p.issuer)
  requireValid(root && root.issuer.trim() && roots.filter((r) => r.issuer === root.issuer).length === 1)
  const key = await crypto.subtle.importKey('raw', hex(root.publicKey, 32), 'Ed25519', false, ['verify'])
  requireValid(await crypto.subtle.verify('Ed25519', key, hex(signature, 64), encode(canonical(p))))
  return root
}
export async function authenticate(
  packet: Packet,
  roots: Root[],
  scope: Scope | undefined,
  historical: boolean,
) {
  const root = await verifyPacket(packet, roots)
  const p = packet.payload,
    now = Date.now()
  const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
  requireValid(
    p.version === 1 &&
      (p.enrollment === undefined || p.enrollment === 'account') &&
      (p.brief === undefined || (p.enrollment === 'account' && typeof p.brief === 'string' &&
        p.brief.length <= 2048 && JSON.parse(p.brief).schema === 'stemproof/brief/1')) &&
      p.network === 'testnet' &&
      uuid.test(p.space) &&
      uuid.test(p.project) &&
      uuid.test(p.id) &&
      (!scope || (scope.space === p.space && scope.project === p.project)) &&
      Number.isSafeInteger(p.revision) &&
      p.revision > 0 &&
      [p.issuedAt, p.asOf, p.expires].every(Number.isSafeInteger) &&
      p.issuedAt > 0 &&
      p.issuedAt <= p.asOf &&
      p.asOf <= now + CLOCK_SKEW_MS &&
      p.expires > p.issuedAt &&
      p.expires <= 8640000000000000 &&
      Array.isArray(p.revocations),
  )
  let until = Math.min(p.expires, p.asOf + 1)
  for (const r of p.revocations) {
    requireValid(Number.isSafeInteger(r.effectiveAt) && uuid.test(r.bindingId))
    until = Math.min(until, r.effectiveAt)
  }
  requireValid(historical ? until > p.issuedAt : now < p.expires && !p.revocations.length)
  const policy = JSON.parse(p.policy)
  const deployment = policy.epoch === LEGACY_TESTNET_IDENTITY.epoch ? LEGACY_TESTNET_IDENTITY : TESTNET_IDENTITY
  for (const [k, v] of Object.entries(deployment)) {
    if (k !== 'networkId' && k !== 'firstLedger') requireValid(policy[k] === v)
  }
  requireValid(
    policy.schema === 'stemproof/policy/1' &&
      policy.issuedAt === String(Math.floor(p.issuedAt / 1000)) &&
      Number.isInteger(policy.firstLedger) &&
      Number.isInteger(policy.lastLedger) &&
      policy.firstLedger >= deployment.firstLedger &&
      policy.lastLedger >= policy.firstLedger &&
      policy.signers.length > 0 &&
      policy.signers.every((s: { publicKey: string }) => s.publicKey !== root.publicKey),
  )
  const validators = encode(p.validators)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', validators))
  requireValid(
    policy.validatorFileSha256 === Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join(''),
  )
  const files = await readReviewKit(new File([reviewKit(encode(p.policy), validators)], 'managed.spteam'))
  return { files, packet, from: p.issuedAt, until }
}
export type Managed = Awaited<ReturnType<typeof authenticate>>
