import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { validateOrder } from '@stemproof/generated/stemproof.js'
import { db } from '../orders/db'
import type { Journal } from '../catalog/payment'
import { trustSnapshot, verifyReceipt } from '../receipts/verify'
import { packPqKeyRecord, unpackPqKeyRecord, type PortablePqKeyRecord } from '../../../../packages/stellar/src/pqKeys'

const encodeJson = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

const FORMAT = 'stemproof-recovery/1'
const PAYLOAD = 'stemproof-recovery-payload/1'
const PQ_FORMAT = 'stemproof-pq-keys/1'
const PQ_PAYLOAD = 'stemproof-pq-keys-payload/1'
const ITERATIONS = 310000
const MAX_FILE_BYTES = 16 * 1024 * 1024
const MAX_ORDERS = 1000

export const toBase64 = (bytes: Uint8Array) => {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    const end = Math.min(bytes.length, offset + 0x8000)
    let chunk = ''
    for (let index = offset; index < end; index += 1) chunk += String.fromCharCode(bytes[index]!)
    binary += chunk
  }
  return btoa(binary)
}
export const fromBase64 = (value: unknown) => {
  if (typeof value !== 'string' || value.length > MAX_FILE_BYTES * 2) throw Error('Recovery file is damaged.')
  let binary: string
  try { binary = atob(value) } catch { throw Error('Recovery file is damaged.') }
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const hex64 = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

type PortableOrder = Omit<Journal, 'masters' | 'proof' | 'setup'> & {
  proof: string | null
  setup: { policy: string; validators: string; snapshot?: import('@stemproof/stellar').TrustSnapshot }
}

function packJournal(j: Journal): PortableOrder {
  const { masters: _masters, proof, setup, ...rest } = j
  return {
    ...structuredClone(rest),
    proof: proof ? toBase64(proof) : null,
    setup: { ...setup, policy: toBase64(setup.policy), validators: toBase64(setup.validators) },
  }
}

function validateJournal(value: unknown, wallet: string): Journal {
  if (!isRecord(value) || !isRecord(value.order) || !isRecord(value.brief) || !isRecord(value.mix) ||
      !Array.isArray(value.stems) || value.stems.length !== 3 || !isRecord(value.setup)) {
    throw Error('Recovery data is incomplete.')
  }
  const order = value.order as unknown as Journal['order']
  if (!isRecord(order.purchase) || typeof order.purchase.payer !== 'string' ||
      typeof order.purchase.orderId !== 'string' || !Array.isArray(order.purchase.items) ||
      order.purchase.items.length !== 3 || !Array.isArray(order.privateTerms) || order.privateTerms.length !== 3) {
    throw Error('Recovery order data is incomplete.')
  }
  if (order.purchase.payer !== value.account || value.account !== wallet) {
    throw Error('This recovery file belongs to a different wallet.')
  }
  if (!hex64(value.txHash) || !hex64(value.digest) || !finite(value.created) || !finite(value.expires)) {
    throw Error('Recovery order identifiers are damaged.')
  }
  if (!finite(value.mix.masterFrames) || value.mix.masterFrames <= 0 ||
      !Array.isArray(value.mix.tracks) || value.mix.tracks.length !== 3) {
    throw Error('Recovery mix data is damaged.')
  }
  for (const track of value.mix.tracks as unknown[]) {
    if (!isRecord(track) || !finite(track.inFrame) || !finite(track.outFrame) || !finite(track.startFrame) ||
        !finite(track.gainQ16) || typeof track.mute !== 'boolean') throw Error('Recovery mix data is damaged.')
  }
  for (const stem of value.stems as unknown[]) {
    if (!isRecord(stem) || typeof stem.id !== 'string' || typeof stem.title !== 'string' ||
        typeof stem.artistName !== 'string' || typeof stem.grantSignature !== 'string' ||
        !finite(stem.frames) || stem.frames <= 0 || !isRecord(stem.grant)) throw Error('Recovery recording data is damaged.')
  }
  const policy = fromBase64(value.setup.policy)
  const validators = fromBase64(value.setup.validators)
  if (order.profile !== TESTNET.epoch || (value.quoteHash !== undefined && value.quoteHash !== value.txHash))
    throw Error('Recovery payment mismatch.')
  const snapshot = trustSnapshot(TESTNET, { policy, validators, snapshot: value.setup.snapshot as import('@stemproof/stellar').TrustSnapshot })
  if (validateOrder(encodeJson(order), policy) !== value.digest) throw Error('Recovery order digest mismatch.')
  let proof: Uint8Array | undefined
  if (value.proof !== null && value.proof !== undefined) {
    proof = fromBase64(value.proof)
    if (!isRecord(value.attempt) || value.attempt.stage !== 'confirmed' || !finite(value.attempt.ledger)) {
      throw Error('Recovery proof has no confirmed settlement.')
    }
    verifyReceipt(order, value.txHash, proof, policy, validators, value.attempt.ledger)
  }
  const portable = { ...value }
  delete portable.proof
  delete portable.setup
  delete portable.masters
  const base = {
    ...portable,
    order,
    setup: { policy, validators, snapshot },
  } as unknown as Journal
  return proof ? { ...base, proof } : base
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number, usage: KeyUsage) {
  if (password.length < 8) throw Error('Use a passphrase of at least 8 characters.')
  if (!globalThis.crypto?.subtle) throw Error('Encrypted recovery needs a modern browser with WebCrypto.')
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt.slice(), iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

export function backupOrders(account: string, password: string, rows: Journal[]) {
  return encryptBackup(account, password, {
    schema: PAYLOAD,
    exportedAt: new Date().toISOString(),
    orders: rows.map(packJournal),
  }, FORMAT)
}

export async function createRecoveryFile(account: string, password: string) {
  const rows = await db.orders.where('account').equals(account).reverse().sortBy('created')
  if (!rows.length) throw Error('No local purchases found for this wallet.')
  const blob = await backupOrders(account, password, rows)
  const date = new Date().toISOString().slice(0, 10)
  const name = 'stemproof-recovery-' + account.slice(0, 8) + '-' + date + '.stemproof'
  return { blob,name,count:rows.length }
}

export async function encryptBackup(account:string,password:string,payload:unknown,format:string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(password, salt, ITERATIONS, 'encrypt')
  const plaintext = encodeJson(payload)
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv.slice() }, key, plaintext))
  const envelope = {
    format,
    wallet: account,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    payload: toBase64(encrypted),
  }
  const blob = new Blob([JSON.stringify(envelope)], { type: 'application/json' })
  if (blob.size > MAX_FILE_BYTES) throw Error('Recovery file is too large.')
  return blob
}

export async function decryptBackup(file: File, password: string, wallet: string, format:string) {
  if (file.size > MAX_FILE_BYTES) throw Error('Recovery file is too large.')
  let envelope: unknown
  try { envelope = JSON.parse(await file.text()) } catch { throw Error('Choose a StemProof recovery file.') }
  if (!isRecord(envelope) || envelope.format !== format || !isRecord(envelope.kdf) || !isRecord(envelope.cipher)) {
    throw Error('Choose a StemProof recovery file.')
  }
  if (typeof envelope.wallet !== 'string' || envelope.wallet !== wallet) {
    throw Error('This recovery file belongs to a different wallet. Connect ' + String(envelope.wallet ?? 'the original wallet') + ' to import it.')
  }
  if (envelope.kdf.name !== 'PBKDF2' || envelope.kdf.hash !== 'SHA-256' || envelope.kdf.iterations !== ITERATIONS ||
      envelope.cipher.name !== 'AES-GCM') throw Error('Unsupported recovery file settings.')
  const salt = fromBase64(envelope.kdf.salt)
  const iv = fromBase64(envelope.cipher.iv)
  if (salt.length !== 16 || iv.length !== 12) throw Error('Recovery file is damaged.')
  const key = await deriveKey(password, salt, ITERATIONS, 'decrypt')
  let plaintext: ArrayBuffer
  try {
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv.slice() }, key, fromBase64(envelope.payload))
  } catch {
    throw Error('Wrong passphrase or damaged recovery file.')
  }
  let payload: unknown
  try { payload = JSON.parse(new TextDecoder().decode(plaintext)) } catch { throw Error('Recovery file is damaged.') }
  return payload
}

export async function importRecoveryFile(file: File, password: string, wallet: string) {
  const payload=await decryptBackup(file,password,wallet,FORMAT)
  if (!isRecord(payload) || payload.schema !== PAYLOAD || !Array.isArray(payload.orders) ||
      !payload.orders.length || payload.orders.length > MAX_ORDERS) {
    throw Error('Recovery file has no valid orders.')
  }
  const validated = payload.orders.map((row) => validateJournal(row, wallet))
  if (new Set(validated.map((row) => row.txHash)).size !== validated.length) {
    throw Error('Recovery file contains duplicate transactions.')
  }
  let imported = 0
  let merged = 0
  await db.transaction('rw', db.orders, async () => {
    for (const row of validated) {
      const existing = await db.orders.get(row.txHash)
      if (existing) {
        if (existing.digest !== row.digest || existing.account !== row.account) {
          throw Error('Recovery conflict for transaction ' + row.txHash.slice(0, 12) + '.')
        }
        const masters = existing.masters ?? row.masters
        const proof = existing.proof ?? row.proof
        const attempt = !existing.proof && row.proof ? row.attempt : existing.attempt ?? row.attempt
        const next: Journal = {
          ...row, ...existing,
          ...(masters ? { masters } : {}),
          ...(proof ? { proof } : {}),
          ...(attempt ? { attempt } : {}),
        }
        await db.orders.put(next)
        merged += 1
      } else {
        await db.orders.add(row)
        imported += 1
      }
    }
  })
  return { imported, merged, total: imported + merged }
}

export async function createPqKeyBackupFile(account: string, password: string) {
  const keys = await db.pqKeys.where('owner').equals(account).toArray()
  if (!keys.length) throw Error('No local post-quantum keys found for this wallet.')
  const blob = await encryptBackup(account, password, {
    schema: PQ_PAYLOAD,
    exportedAt: new Date().toISOString(),
    keys: keys.map(packPqKeyRecord),
  }, PQ_FORMAT)
  const date = new Date().toISOString().slice(0, 10)
  return {
    blob,
    name: 'stemproof-pq-keys-' + account.slice(0, 8) + '-' + date + '.stemproof-pq',
    count: keys.length,
  }
}

export async function importPqKeyBackupFile(file: File, password: string, wallet: string) {
  const payload = await decryptBackup(file, password, wallet, PQ_FORMAT)
  if (!isRecord(payload) || payload.schema !== PQ_PAYLOAD || !Array.isArray(payload.keys) || !payload.keys.length) {
    throw Error('PQ key backup file has no valid keys.')
  }
  const records = payload.keys.map((raw) => {
    const rec = unpackPqKeyRecord(raw as PortablePqKeyRecord)
    if (rec.owner !== wallet) throw Error('This PQ key backup belongs to a different wallet.')
    return rec
  })
  await db.transaction('rw', db.pqKeys, async () => {
    for (const rec of records) {
      await db.pqKeys.put(rec)
    }
  })
  return { imported: records.length }
}
