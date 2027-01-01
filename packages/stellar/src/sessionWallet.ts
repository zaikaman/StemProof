import { Keypair, Networks, StrKey, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { CheckoutError } from './errors.ts'
import {
  fundTestnetAccount,
  testnetBalance,
  signingPassphrase,
  walletMessages,
  type PayoutWallet,
} from './wallet.ts'
import {
  assertUsdcSetupTransaction,
  ensureTestnetUsdcWithSigner,
  type TestnetUsdcSetupOptions,
} from './usdcSetup.ts'

const DB_NAME = 'stemproof.sessionWallet'
const DB_VERSION = 1
const STORE_NAME = 'keys'
const KEY_ID = 'primary'
let sessionGeneration = 0

interface StoredSessionKey {
  privateKey: CryptoKey
  rawPublicKey: Uint8Array
}

function requireIndexedDb(): IDBFactory {
  if (typeof indexedDB === 'undefined') {
    throw new CheckoutError('WalletRefused')
  }
  return indexedDB
}

function openSessionDb(): Promise<IDBDatabase> {
  const idb = requireIndexedDb()
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open session wallet store'))
  })
}

async function readStoredKey(): Promise<StoredSessionKey | null> {
  const db = await openSessionDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const req = store.get(KEY_ID)
      req.onsuccess = () => {
        const value = req.result as StoredSessionKey | undefined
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
      req.onerror = () => reject(req.error ?? new Error('Failed to read session wallet key'))
    })
  } finally {
    db.close()
  }
}

async function writeStoredKey(record: StoredSessionKey): Promise<void> {
  const db = await openSessionDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      store.put(record, KEY_ID)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to persist session wallet key'))
    })
  } finally {
    db.close()
  }
}

async function loadOrCreateSessionKey(): Promise<StoredSessionKey> {
  const existing = await readStoredKey()
  if (existing && !existing.privateKey.extractable) {
    return existing
  }
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair
  if (pair.privateKey.extractable) {
    throw new Error('Session wallet key must be non-extractable')
  }
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const record: StoredSessionKey = { privateKey: pair.privateKey, rawPublicKey: rawPub }
  await writeStoredKey(record)
  return record
}

export async function hasSessionWallet(): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false
  try {
    return (await readStoredKey()) !== null
  } catch {
    return false
  }
}

export async function resetSessionWallet(): Promise<void> {
  sessionGeneration++
  if (typeof indexedDB === 'undefined') return
  const db = await openSessionDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      store.delete(KEY_ID)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear session wallet key'))
    })
  } finally {
    db.close()
  }
}

export interface SessionWalletOptions {
  autoFund?: boolean
  isCurrent?: () => boolean
}

export async function connectSessionWallet(
  onChange: () => void,
  options: SessionWalletOptions = {},
): Promise<PayoutWallet> {
  const generation = ++sessionGeneration
  const { privateKey, rawPublicKey } = await loadOrCreateSessionKey()
  const account = StrKey.encodeEd25519PublicKey(Buffer.from(rawPublicKey))
  const verifier = Keypair.fromPublicKey(account)
  let connected = true

  const ensureActive = () => {
    if (!connected || generation !== sessionGeneration || options.isCurrent?.() === false ||
        !StrKey.isValidEd25519PublicKey(account)) {
      throw new CheckoutError('WalletChanged')
    }
  }

  async function ensureTestnetUsdc(options?: TestnetUsdcSetupOptions) {
    ensureActive()
    return ensureTestnetUsdcWithSigner(
      account,
      async (envelopeXdr) => {
        ensureActive()
        const tx = assertUsdcSetupTransaction(account, envelopeXdr)
        const txHash = tx.hash()
        const signature = Buffer.from(
          await crypto.subtle.sign('Ed25519', privateKey, new Uint8Array(txHash)),
        )
        ensureActive()
        if (!verifier.verify(txHash, signature)) {
          onChange()
          throw new CheckoutError('WalletChanged')
        }
        tx.signatures.push(
          new xdr.DecoratedSignature({
            hint: verifier.signatureHint(),
            signature,
          }),
        )
        return tx.toXDR()
      },
      options,
    )
  }

  ensureActive()
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
  if (options.autoFund !== false && !isOffline) {
    try {
      const current = await testnetBalance(account)
      ensureActive()
      let funded = current !== null && BigInt(current) > 0n
      if (!funded) {
        funded = await fundTestnetAccount(account).catch(() => false)
        ensureActive()
      }
      if (funded) {
        await ensureTestnetUsdc().catch(() => undefined)
        ensureActive()
      }
    } catch {
      // Allow connecting even if RPC/Friendbot/Horizon is momentarily unreachable; UI offers retry funding/USDC setup.
    }
  }

  async function balance(): Promise<string | null> {
    ensureActive()
    const value = await testnetBalance(account)
    ensureActive()
    return value
  }

  async function signMessage(message: string): Promise<string> {
    ensureActive()
    const prefixed = new TextEncoder().encode('Stellar Signed Message:\n' + message)
    const digest = await crypto.subtle.digest('SHA-256', prefixed)
    ensureActive()
    const signature = Buffer.from(await crypto.subtle.sign('Ed25519', privateKey, digest))
    ensureActive()
    if (!verifier.verifyMessage(Buffer.from(message, 'utf8'), signature)) {
      onChange()
      throw new CheckoutError('WalletChanged')
    }
    return signature.toString('hex')
  }

  ensureActive()
  return {
    account,
    walletId: 'session',
    walletName: 'Testnet Session Wallet',
    signMessage,
    ...walletMessages(signMessage),
    async signContractTx(envelopeXdr: string, networkPassphrase: string): Promise<string> {
      ensureActive()
      if (networkPassphrase !== Networks.TESTNET) throw new CheckoutError('UntrustedNetwork')
      const tx = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase)
      if (!('operations' in tx) || tx.operations.length !== 1) throw new CheckoutError('ChangedTransaction')
      const signature = Buffer.from(await crypto.subtle.sign('Ed25519', privateKey, new Uint8Array(tx.hash())))
      ensureActive()
      const hint = verifier.signatureHint()
      tx.signatures.push(new xdr.DecoratedSignature({ hint, signature }))
      return tx.toXDR()
    },
    ensureTestnetUsdc,
    balance,
    async funded() {
      const value = await balance()
      return value !== null && BigInt(value) > 0n
    },
    async sign(envelopeXdr, reviewed) {
      ensureActive()
      const tx = new Transaction(envelopeXdr, signingPassphrase(account, envelopeXdr, reviewed))
      const txHash = tx.hash()
      const signature = Buffer.from(
        await crypto.subtle.sign('Ed25519', privateKey, new Uint8Array(txHash)),
      )
      ensureActive()
      if (!verifier.verify(txHash, signature)) {
        onChange()
        throw new CheckoutError('WalletChanged')
      }
      tx.signatures.push(
        new xdr.DecoratedSignature({
          hint: verifier.signatureHint(),
          signature,
        }),
      )
      return tx.toXDR()
    },
    async disconnect() {
      connected = false
    },
  }
}
