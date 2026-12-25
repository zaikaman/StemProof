/**
 * Encrypted browser keystore and SEP-53 wallet binding helpers for CAP-87
 * hybrid Ed25519 + ML-DSA-44 post-quantum signing keys.
 *
 * All ML-DSA-44 keygen, PoP signing, and verification MUST run through the
 * compiled Rust/WASM `ml-dsa 0.1.3` bindings (`@stemproof/generated/stemproof.js`).
 */

export const PQ_ALGORITHM = 'ML-DSA-44' as const
export const PQ_PUBLIC_KEY_BYTES = 1312
export const PQ_SIGNATURE_BYTES = 2420
export const PQ_SEED_BYTES = 32
export const PQ_KDF_ITERATIONS = 310_000
export const PQ_CTX_POP = 'StemProof/v4/pq_key_pop'
export const PQ_CTX_STANDING_GRANT = 'StemProof/v4/standing_grant'
export const PQ_CTX_PRIVATE_GRANT = 'StemProof/v4/private_grant'
export const PQ_CTX_EDITION = 'StemProof/v4/edition'

export interface PqKeyRecord {
  keyId: string
  owner: string
  networkId: string
  deploymentEpoch: string
  algorithm: typeof PQ_ALGORITHM
  publicKey: Uint8Array
  wrappedPrivateKey: ArrayBuffer
  salt: Uint8Array
  iv: Uint8Array
  walletBindingSig: string
  popSig: string
  registeredOnChain: boolean
  registerTxHash?: string
  createdAt: string
}

export interface PortablePqKeyRecord {
  keyId: string
  owner: string
  networkId: string
  deploymentEpoch: string
  algorithm: typeof PQ_ALGORITHM
  publicKey: string
  wrappedPrivateKey: string
  salt: string
  iv: string
  walletBindingSig: string
  popSig: string
  registeredOnChain: boolean
  registerTxHash?: string
  createdAt: string
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 0x8000)))
  }
  return btoa(binary)
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function hexToBytes(hex: string): Uint8Array {
  if (!/^[a-f0-9]*$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error('Invalid hex string.')
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  if (passphrase.length < 8) {
    throw new Error('Use a passphrase of at least 8 characters to protect your PQ key.')
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error('Encrypted PQ key storage requires WebCrypto.')
  }
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations: PQ_KDF_ITERATIONS },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

export async function wrapPqSeed(
  seed: Uint8Array,
  passphrase: string,
): Promise<{ wrappedPrivateKey: ArrayBuffer; salt: Uint8Array; iv: Uint8Array }> {
  if (seed.length !== PQ_SEED_BYTES) {
    throw new Error('ML-DSA-44 seed must be exactly 32 bytes.')
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveAesKey(passphrase, salt, 'encrypt')
  const wrappedPrivateKey = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv) },
    key,
    new Uint8Array(seed),
  )
  return { wrappedPrivateKey, salt, iv }
}

export async function unwrapPqSeed(
  record: Pick<PqKeyRecord, 'wrappedPrivateKey' | 'salt' | 'iv'>,
  passphrase: string,
): Promise<Uint8Array> {
  const key = await deriveAesKey(passphrase, record.salt, 'decrypt')
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
      key,
      record.wrappedPrivateKey,
    )
    const out = new Uint8Array(plain)
    if (out.length !== PQ_SEED_BYTES) {
      throw new Error('Corrupted PQ key seed length.')
    }
    return out
  } catch {
    throw new Error('Wrong passphrase or damaged PQ key backup.')
  }
}

export function formatWalletPqBindText(digestHex: string): string {
  if (!/^[a-f0-9]{64}$/.test(digestHex)) {
    throw new Error('PQ binding digest must be 64 lowercase hex characters.')
  }
  return `StemProof: bind pq key\n${digestHex}`
}

export function packPqKeyRecord(record: PqKeyRecord): PortablePqKeyRecord {
  return {
    keyId: record.keyId,
    owner: record.owner,
    networkId: record.networkId,
    deploymentEpoch: record.deploymentEpoch,
    algorithm: record.algorithm,
    publicKey: toBase64(record.publicKey),
    wrappedPrivateKey: toBase64(new Uint8Array(record.wrappedPrivateKey)),
    salt: toBase64(record.salt),
    iv: toBase64(record.iv),
    walletBindingSig: record.walletBindingSig,
    popSig: record.popSig,
    registeredOnChain: record.registeredOnChain,
    ...(record.registerTxHash ? { registerTxHash: record.registerTxHash } : {}),
    createdAt: record.createdAt,
  }
}

export function unpackPqKeyRecord(raw: PortablePqKeyRecord): PqKeyRecord {
  if (raw.algorithm !== PQ_ALGORITHM || !/^[a-f0-9]{64}$/.test(raw.keyId)) {
    throw new Error('Unsupported PQ key record.')
  }
  const publicKey = fromBase64(raw.publicKey)
  if (publicKey.length !== PQ_PUBLIC_KEY_BYTES) {
    throw new Error('Invalid ML-DSA-44 public key length.')
  }
  const wrapped = fromBase64(raw.wrappedPrivateKey)
  const salt = fromBase64(raw.salt)
  const iv = fromBase64(raw.iv)
  if (salt.length !== 16 || iv.length !== 12) {
    throw new Error('Invalid PQ key encryption parameters.')
  }
  return {
    keyId: raw.keyId,
    owner: raw.owner,
    networkId: raw.networkId,
    deploymentEpoch: raw.deploymentEpoch,
    algorithm: PQ_ALGORITHM,
    publicKey,
    wrappedPrivateKey: wrapped.buffer.slice(wrapped.byteOffset, wrapped.byteOffset + wrapped.byteLength) as ArrayBuffer,
    salt,
    iv,
    walletBindingSig: raw.walletBindingSig,
    popSig: raw.popSig,
    registeredOnChain: Boolean(raw.registeredOnChain),
    ...(raw.registerTxHash ? { registerTxHash: raw.registerTxHash } : {}),
    createdAt: raw.createdAt,
  }
}
