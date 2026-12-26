import { Buffer } from 'buffer'
import { StrKey } from '@stellar/stellar-sdk'
import { normalizeDelegatePubkeyHex } from './smartAccountWallet.ts'

const DB_NAME = 'stemproof.delegateKeys'
const DB_VERSION = 1
const STORE_NAME = 'keys'

interface StoredDelegateKey {
  delegatePubkeyHex: string
  privateKey: CryptoKey
  rawPublicKey: Uint8Array
  createdAt: string
}

function requireIndexedDb(): IDBFactory {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is unavailable in this browser environment.')
  }
  return indexedDB
}

function openDelegateDb(): Promise<IDBDatabase> {
  const idb = requireIndexedDb()
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'delegatePubkeyHex' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open delegate keystore.'))
  })
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Generates a non-extractable Ed25519 delegate keypair inside WebCrypto and
 * stores the handle in IndexedDB. The private key bytes cannot be exported
 * by application JavaScript.
 */
export async function generateDelegateKeypair(): Promise<{
  delegatePubkeyHex: string
  gAddress: string
}> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('WebCrypto is unavailable in this browser.')
  }
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair
  if (pair.privateKey.extractable) {
    throw new Error('Delegate key must be non-extractable.')
  }
  const rawPublicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  if (rawPublicKey.byteLength !== 32) {
    throw new Error('Unexpected Ed25519 public key length.')
  }
  const delegatePubkeyHex = toHex(rawPublicKey)
  const record: StoredDelegateKey = {
    delegatePubkeyHex,
    privateKey: pair.privateKey,
    rawPublicKey,
    createdAt: new Date().toISOString(),
  }
  const db = await openDelegateDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save delegate key.'))
    })
  } finally {
    db.close()
  }
  return {
    delegatePubkeyHex,
    gAddress: StrKey.encodeEd25519PublicKey(Buffer.from(rawPublicKey)),
  }
}

async function readDelegateKey(delegatePubkey: string): Promise<StoredDelegateKey | null> {
  if (typeof indexedDB === 'undefined') return null
  let keyHex: string
  try {
    keyHex = normalizeDelegatePubkeyHex(delegatePubkey)
  } catch {
    return null
  }
  const db = await openDelegateDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(keyHex)
      req.onsuccess = () => {
        const value = req.result as StoredDelegateKey | undefined
        if (
          value &&
          value.privateKey &&
          value.rawPublicKey instanceof Uint8Array &&
          value.rawPublicKey.byteLength === 32
        ) {
          resolve(value)
        } else {
          resolve(null)
        }
      }
      req.onerror = () => reject(req.error ?? new Error('Failed to read delegate key.'))
    })
  } finally {
    db.close()
  }
}

export async function hasDelegateKey(delegatePubkey: string): Promise<boolean> {
  try {
    return (await readDelegateKey(delegatePubkey)) !== null
  } catch {
    return false
  }
}

export async function signWithDelegateKey(
  delegatePubkey: string,
  payload: Uint8Array,
): Promise<Uint8Array> {
  const stored = await readDelegateKey(delegatePubkey)
  if (!stored) {
    throw new Error(
      'No browser signing key found for this delegate. Generate a browser agent key in Campaigns -> Passkey account.',
    )
  }
  const data = new Uint8Array(payload)
  const sig = await crypto.subtle.sign('Ed25519', stored.privateKey, data)
  const bytes = new Uint8Array(sig)
  if (bytes.byteLength !== 64) {
    throw new Error('Unexpected Ed25519 signature length.')
  }
  return bytes
}

export async function deleteDelegateKey(delegatePubkey: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  let keyHex: string
  try {
    keyHex = normalizeDelegatePubkeyHex(delegatePubkey)
  } catch {
    return
  }
  const db = await openDelegateDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(keyHex)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete delegate key.'))
    })
  } finally {
    db.close()
  }
}
