import { proofBytes } from '../../../../packages/ui/src/managedTrust'
import { openSigningKey } from './crypto'
import type { KeyFile, KeyRole } from './keyfile'

export type KeySession = Readonly<{
  role: KeyRole
  publicKey: string
  payout?: string
  sign(bytes: Uint8Array, action?: 'sign quote' | 'approve license'): Promise<Uint8Array>
  enroll?(statement: unknown): Promise<Uint8Array>
  lock(): void
}>

export const IDLE_MS = 5 * 60 * 1000

export async function unlock(file: KeyFile, role: KeyRole, passphrase: string,
  expectedPublicKey?: string, onLock?: () => void): Promise<KeySession> {
  const snapshot = Object.freeze({ ...file })
  if (snapshot.role !== role || (expectedPublicKey !== undefined && snapshot.publicKey !== expectedPublicKey)) {
    throw new Error('Key role or public fingerprint does not match.')
  }
  if (!globalThis.crypto?.subtle) throw new Error('Local Web Crypto unavailable.')
  try {
    return session(snapshot, await openSigningKey(snapshot, passphrase), onLock)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotSupportedError') {
      throw new Error('This browser does not support local Ed25519 signing.')
    }
    throw new Error('Cannot unlock key. Check the passphrase and encrypted file.')
  }
}

// Keep the signing closure separate from the passphrase and wrapped bytes.
function session({ role, publicKey }: KeyFile, key: CryptoKey | null, onLock?: () => void): KeySession {
  let until = Date.now() + IDLE_MS
  let timer = setTimeout(lock, IDLE_MS)
  if (typeof window !== 'undefined') window.addEventListener('pagehide', lock)
  function lock() {
    if (!key) return
    key = null
    clearTimeout(timer)
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', lock)
    onLock?.()
  }
  function current() {
    if (Date.now() >= until) lock()
    if (!key) throw new Error('Signing key is locked.')
    return key
  }
  let pending = false
  async function authorize(message: Uint8Array) {
    if (pending) throw Error('A signature is already in progress.')
    pending = true
    try {
      const bytes = await crypto.subtle.sign('Ed25519', current(), new Uint8Array(message))
      current()
      if (role === 'editor') {
        clearTimeout(timer)
        until = Date.now() + IDLE_MS
        timer = setTimeout(lock, IDLE_MS)
      }
      return new Uint8Array(bytes)
    } finally {
      if (role === 'musician') lock()
      pending = false
    }
  }
  async function sign(message: Uint8Array) {
    if (message.length !== 32) throw new Error('Expected a 32-byte signing digest.')
    return authorize(message)
  }
  async function enroll(statement: unknown) {
    if (!statement || typeof statement !== 'object' || !('role' in statement) || statement.role !== role)
      throw Error('Use the signing key for this role.')
    return authorize(proofBytes('key', statement))
  }
  return Object.freeze({ role, publicKey, sign, enroll, lock })
}
