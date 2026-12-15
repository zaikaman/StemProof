import { BindingError, strictJson, validateOrder } from '@stemproof/generated/stemproof.js'
import {
  inspect, resolveProfile, validateApplied,
  type Attempt, type Policy, type SignedOrder,
} from '@stemproof/stellar'
import { db, orderKey, type OrderRecord } from './db'
import { getAttempts, mergeAttempts, toAttempt } from './journal'

const schema = 'stemproof/recovery/1'
export const recoveryLimit = 16 * 1024 * 1024
const xdrLimit = 4 * 1024 * 1024
const maxRows = 32
const utf8 = new TextEncoder()
const bytes = (data: unknown) => utf8.encode(JSON.stringify(data))
const attemptFields: (keyof Attempt)[] = [
  'txHash', 'sequence', 'minTime', 'maxTime', 'stage', 'envelopeXdr',
  'ledger', 'resultXdr', 'resultMetaXdr', 'feeStroops',
]

function exact(value: unknown, fields: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== fields.length || fields.some(k => !Object.hasOwn(value, k))) {
    throw new Error('Unexpected recovery fields')
  }
}

function decimal(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value)
    && BigInt(value) <= 0xffff_ffff_ffff_ffffn
}

function xdr(value: unknown) {
  if (typeof value !== 'string' || !value.length || value.length % 4 !== 0) throw new Error('Missing or invalid XDR')
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const size = value.length / 4 * 3 - padding
  if (size > xdrLimit || size % 4 !== 0) throw new Error('Invalid XDR size')
  if (btoa(atob(value)) !== value) throw new Error('Invalid XDR encoding')
}

function checkAttempts(order: SignedOrder, policy: Policy, attempts: Attempt[]) {
  const profile = resolveProfile(order.profile)
  if (profile.epoch !== policy.epoch || profile.networkPassphrase !== policy.networkPassphrase
    || profile.checkout !== policy.checkout || profile.nativeSac !== policy.nativeSac
    || profile.deploymentWasmHash !== policy.deploymentWasmHash || profile.protocol !== policy.protocol
    || profile.networkId !== order.purchase?.networkId) throw new Error('Recovery profile mismatch')
  let digest: string
  try {
    digest = validateOrder(bytes(order), bytes(policy))
  } catch (error) {
    if (error instanceof BindingError) error.free()
    throw new Error('The recovery order, consent signatures or independent roster are invalid')
  }
  const hashes = new Set<string>()
  for (const row of attempts) {
    exact(row, attemptFields)
    if (typeof row.txHash !== 'string' || !/^[0-9a-f]{64}$/.test(row.txHash) || hashes.has(row.txHash)) {
      throw new Error('Invalid or repeated transaction hash')
    }
    hashes.add(row.txHash)
    if (!decimal(row.sequence) || row.sequence === '0' || BigInt(row.sequence) > 0x7fff_ffff_ffff_ffffn
      || !decimal(row.minTime) || !decimal(row.maxTime) || BigInt(row.maxTime) <= BigInt(row.minTime)) {
      throw new Error('Invalid recovery sequence or time bounds')
    }
    xdr(row.envelopeXdr)
    if (row.stage === 'signed_unsent' || row.stage === 'send_started') {
      if (row.ledger !== null || row.resultXdr !== null || row.resultMetaXdr !== null || row.feeStroops !== null) {
        throw new Error('Pending attempts cannot have a ledger result')
      }
      const signed = inspect(order.purchase, row.envelopeXdr, profile, true)
      if (signed.txHash !== row.txHash || signed.sequence !== row.sequence
        || signed.minTime !== row.minTime || signed.maxTime !== row.maxTime) {
        throw new Error('Recovery attempt differs from signed envelope')
      }
    } else if (row.stage === 'failed' || row.stage === 'confirmed') {
      if (typeof row.ledger !== 'number' || !Number.isInteger(row.ledger) || row.ledger < 1
        || row.ledger > 0xffff_ffff || !decimal(row.feeStroops)) throw new Error('Invalid ledger or fee')
      xdr(row.resultXdr)
      if (row.resultMetaXdr !== null) xdr(row.resultMetaXdr)
      // The RPC validator also inspects the signed envelope and matches its bounds.
      validateApplied(order, row, digest)
    } else throw new Error('Unsupported recovery stage')
  }
  return digest
}

/** A journal is a set of claims. Only reconciliation can establish an outcome. */
export async function importRecovery(data: Uint8Array, policy: Policy, store = db): Promise<OrderRecord> {
  if (!data.length || data.length > recoveryLimit) throw new Error('Recovery file must be 1 byte to 16 MiB')
  let file: SignedOrder & { schema: string, attempts: Attempt[] }
  try {
    file = JSON.parse(strictJson(data))
  } catch (error) {
    if (error instanceof BindingError) error.free()
    throw new Error('Invalid recovery JSON')
  }
  exact(file, ['schema', 'profile', 'purchase', 'privateTerms', 'attempts'])
  const { profile, purchase, privateTerms, attempts } = file
  if (file.schema !== schema || typeof profile !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(profile)
    || !Array.isArray(attempts) || !attempts.length || attempts.length > maxRows) {
    throw new Error('Invalid recovery version, profile or attempt count')
  }
  const order = { profile, purchase, privateTerms }
  const digest = checkAttempts(order, policy, attempts)
  await mergeAttempts(order, digest, attempts, store)
  const record = await store.orders.get(orderKey(order))
  if (!record) throw new Error('Recovery order no longer available')
  return record
}

/** Paginate already validated rows. An oversized row fails the entire export. */
export function encodeSnapshots({ profile, purchase, privateTerms }: SignedOrder, attempts: Attempt[]) {
  if (!attempts.length) throw new Error('There are no signed attempts to export')
  const header = JSON.stringify({ schema, profile, purchase, privateTerms }).slice(0, -1) + ',"attempts":['
  const overhead = utf8.encode(header).length + 2
  const parts: Uint8Array<ArrayBuffer>[] = []
  const rows: string[] = []
  let length = overhead
  function flush() {
    parts.push(utf8.encode(header + rows.join(',') + ']}'))
    rows.length = 0
    length = overhead
  }
  for (const attempt of attempts) {
    const json = JSON.stringify(toAttempt(attempt))
    const size = utf8.encode(json).length
    if (overhead + size > recoveryLimit) throw new Error('A recovery entry exceeds 16 MiB')
    if (rows.length === maxRows || (rows.length && length + 1 + size > recoveryLimit)) flush()
    length += (rows.length ? 1 : 0) + size
    rows.push(json)
  }
  flush()
  return parts
}

export async function exportRecovery(key: string, policy: Policy, store = db) {
  const { record, attempts } = await store.transaction('r', store.orders, store.attempts, async () => ({
    record: await store.orders.get(key),
    attempts: (await getAttempts(key, store)).map(toAttempt),
  }))
  if (!record) throw new Error('Order not found')
  const { profile, purchase, privateTerms } = record
  const order = { profile, purchase, privateTerms }
  if (checkAttempts(order, policy, attempts) !== record.digest) throw new Error('Journal order mismatch')
  return encodeSnapshots(order, attempts)
}
