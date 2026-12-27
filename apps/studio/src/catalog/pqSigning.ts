import {
  pqSign,
  pqVerify,
  pqWalletBindMessage,
} from '@stemproof/generated/stemproof.js'
import { StrKey } from '@stemproof/stellar'
import { ARRANGEMENT_V4_PQ } from '../../../../packages/stellar/src/deployment'
import {
  PQ_CTX_EDITION,
  formatWalletPqBindText,
  PQ_CTX_POP,
  PQ_CTX_PRIVATE_GRANT,
  PQ_CTX_STANDING_GRANT,
  bytesToHex,
  hexToBytes,
  unwrapPqSeed,
  type PqKeyRecord,
} from '../../../../packages/stellar/src/pqKeys'
import { db } from '../orders/db'

const enc = (value: string) => new TextEncoder().encode(value)

export async function sha256Bytes(parts: Uint8Array[]): Promise<Uint8Array> {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const buf = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    buf.set(part, offset)
    offset += part.length
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
}

export async function pqBindDigestHex(
  owner: string,
  keyIdHex: string,
  networkIdHex: string = ARRANGEMENT_V4_PQ.networkId,
  contractId: string = ARRANGEMENT_V4_PQ.checkout,
): Promise<string> {
  const digest = await sha256Bytes([
    enc('StemProof/v4/pq_key_bind\0'),
    hexToBytes(networkIdHex),
    StrKey.decodeContract(contractId),
    StrKey.decodeEd25519PublicKey(owner),
    hexToBytes(keyIdHex),
  ])
  return bytesToHex(digest)
}

export function expectedBindMessage(owner: string, keyIdHex: string): Uint8Array {
  return pqWalletBindMessage(
    hexToBytes(ARRANGEMENT_V4_PQ.networkId),
    StrKey.decodeContract(ARRANGEMENT_V4_PQ.checkout),
    StrKey.decodeEd25519PublicKey(owner),
    hexToBytes(keyIdHex),
  )
}

export async function getActivePqKey(owner: string): Promise<PqKeyRecord | undefined> {
  const rows = await db.pqKeys.where('owner').equals(owner).reverse().sortBy('createdAt')
  return rows[0]
}

export async function listPqKeys(owner: string): Promise<PqKeyRecord[]> {
  return db.pqKeys.where('owner').equals(owner).reverse().sortBy('createdAt')
}

export type PqSignContext =
  | typeof PQ_CTX_POP
  | typeof PQ_CTX_STANDING_GRANT
  | typeof PQ_CTX_PRIVATE_GRANT
  | typeof PQ_CTX_EDITION

export async function signWithActivePqKey(
  owner: string,
  digest: Uint8Array,
  context: PqSignContext,
  passphrase: string,
): Promise<{ pqKeyId: string; pqSigHex: string; registeredOnChain: boolean }> {
  const active = await getActivePqKey(owner)
  if (!active) {
    throw new Error('No local ML-DSA-44 key found. Open the PQ badge to generate one.')
  }
  if (active.networkId !== ARRANGEMENT_V4_PQ.networkId || active.deploymentEpoch !== ARRANGEMENT_V4_PQ.epoch) {
    throw Error('The active ML-DSA-44 key belongs to another deployment.')
  }
  const seed = await unwrapPqSeed(active, passphrase)
  try {
    const sig = pqSign(seed, digest, enc(context))
    if (!pqVerify(active.publicKey, digest, sig, enc(context))) {
      throw new Error('ML-DSA-44 self-verification failed after signing.')
    }
    return {
      pqKeyId: active.keyId,
      pqSigHex: bytesToHex(sig),
      registeredOnChain: active.registeredOnChain,
    }
  } finally {
    seed.fill(0)
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 0x8000)))
  }
  return btoa(binary)
}

export async function signBoundEvidence(
  wallet: import('@stemproof/stellar').PayoutWallet,
  key: PqKeyRecord,
  digest: string,
  context: typeof PQ_CTX_EDITION | typeof PQ_CTX_PRIVATE_GRANT,
  checkout: string,
  unlock: (label: string) => Promise<string>,
) {
  const passphrase = await unlock(context === PQ_CTX_EDITION ? 'this edition' : 'the private license')
  const signed = await signWithActivePqKey(key.owner, hexToBytes(digest), context, passphrase)
  if (wallet.account !== key.owner || signed.pqKeyId !== key.keyId) throw Error('Wallet or signing key changed.')
  const binding = await pqBindDigestHex(key.owner, key.keyId, key.networkId, checkout)
  const walletPqBindingSig = await wallet.signMessage(formatWalletPqBindText(binding))
  return { publicKey: bytesToHex(key.publicKey), walletPqBindingSig, pqSig: signed.pqSigHex }
}
