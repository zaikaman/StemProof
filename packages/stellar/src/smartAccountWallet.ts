import { Buffer } from 'buffer'
import {
  Account,
  Address,
  Contract,
  Keypair,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { rpcServer, verifiedNetworkHead } from './network.ts'
import type { Profile } from './deployment.ts'
import type { PayoutWallet, Wallet } from './wallet.ts'
import { CheckoutError } from './errors.ts'

export type SmartAccountRole = 'editor' | 'supervisor_agent'
export type SmartAccountStatus = 'active' | 'expired' | 'revoked'

export interface SmartAccountDelegateRecord {
  id: string
  smartAccount: string
  delegatePubkey: string // hex 32-byte Ed25519 pubkey or G-address
  role: SmartAccountRole
  maxPerOrder: string // integer smallest units
  budgetCap: string // integer smallest units
  spent: string
  requiredRightsMask: number
  expiresAt: string // ISO UTC
  humanApprovalRequiredForPrivate: boolean
  nonce: number
  active: boolean
  revocationPending?: boolean
  revokedAt: string | null
  txHash?: string | null
  createdAt: string
}

export interface SmartAccountRecord {
  ownerWallet?: string
  budgetCheckedAt?: number
  contractId: string
  networkId: string
  campaignId: string
  campaignLabel?: string
  credentialId: string // base64url
  rootPubkeyHex: string // 130 hex chars (65-byte uncompressed SEC1 secp256r1)
  asset: string // SAC contract ID
  assetSymbol: 'XLM' | 'USDC'
  budgetCap: string // integer smallest units
  maxPerOrder: string // integer smallest units
  spent: string
  allowedContracts: string[]
  expiresAt: string // ISO UTC
  status: SmartAccountStatus
  delegates: SmartAccountDelegateRecord[]
  deployTxHash?: string | null
  createdAt: string
}

export interface AgentSessionRecord {
  sessionId: string
  networkId: string
  smartAccount: string
  delegateId: string
  delegatePubkey: string
  maxPerOrder: string
  remainingCap: string
  requiredRightsMask: number
  expiresAt: string
  active: boolean
  createdAt: string
}

// NIST P-256 curve order n and half-order n/2 for low-S normalization required by Soroban host.
const P256_ORDER = BigInt('0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551')
const P256_HALF_ORDER = P256_ORDER >> 1n

export const SMART_ACCOUNT_ERROR_MESSAGES: Readonly<Record<number, string>> = Object.freeze({
  1: 'Smart account is not initialized.',
  2: 'Smart account is already initialized.',
  3: 'Invalid root passkey or credential ID.',
  4: 'Passkey or delegate authorization signature is invalid.',
  5: 'Campaign smart account has expired.',
  6: 'Unsupported transaction context for this smart account.',
  7: 'Target contract is not on this smart account allowlist.',
  8: 'Delegate key is not registered on this campaign smart account.',
  9: 'Delegate key has been revoked and can no longer spend.',
  10: 'Delegate grant has expired.',
  11: 'Authorization challenge nonce was already used (replay rejected).',
  12: 'Campaign cumulative spend cap exceeded.',
  13: 'Order amount exceeds per-order spend limit.',
  14: 'Granted license flags do not satisfy the delegate required rights mask.',
  15: 'Private offers require explicit root passkey approval.',
  16: 'Invalid budget policy configuration.',
  17: 'Invalid delegate grant configuration.',
  18: 'No budget policy is configured for this settlement asset.',
})

export function describeSmartAccountError(codeOrMessage: number | string): string {
  if (typeof codeOrMessage === 'number') {
    return SMART_ACCOUNT_ERROR_MESSAGES[codeOrMessage] ?? `Smart account rejected the call (error ${codeOrMessage}).`
  }
  const match = /Error\(Contract,\s*#(\d+)\)/.exec(codeOrMessage)
  if (match) {
    const code = Number(match[1])
    if (SMART_ACCOUNT_ERROR_MESSAGES[code]) return SMART_ACCOUNT_ERROR_MESSAGES[code]
  }
  return codeOrMessage
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

export function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const rem = padded.length % 4
  const normalized = rem === 0 ? padded : padded + '='.repeat(4 - rem)
  return new Uint8Array(Buffer.from(normalized, 'base64'))
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase()
  if (!/^(?:[a-f0-9]{2})*$/.test(clean)) throw new Error('Invalid hex string')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  if (bytes.length === 0) return 0n
  return BigInt('0x' + bytesToHex(bytes))
}

function bigIntTo32Bytes(value: bigint): Uint8Array {
  const hex = value.toString(16).padStart(64, '0')
  return hexToBytes(hex)
}

function readDerInt(buf: Uint8Array, offset: number): { value: Uint8Array; next: number } {
  if (buf[offset] !== 0x02) throw new Error('Invalid DER ECDSA signature')
  const len = buf[offset + 1]
  if (len === undefined || offset + 2 + len > buf.length) throw new Error('Truncated DER ECDSA integer')
  let slice = buf.slice(offset + 2, offset + 2 + len)
  // Strip leading sign-padding 0x00 byte if present.
  while (slice.length > 32 && slice[0] === 0x00) {
    slice = slice.slice(1)
  }
  if (slice.length > 32) throw new Error('DER ECDSA integer exceeds 32 bytes')
  return { value: slice, next: offset + 2 + len }
}

/**
 * Convert a WebAuthn DER-encoded secp256r1 signature into Soroban's fixed
 * 64-byte raw (r || s) representation with canonical low-S normalization.
 */
export function derSignatureToLowSRaw(der: Uint8Array): Uint8Array {
  if (der[0] !== 0x30) throw new Error('Expected DER SEQUENCE')
  let offset = 2
  const seqLen = der[1] ?? 0
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f
    offset = 2 + lenBytes
  }
  const r = readDerInt(der, offset)
  const s = readDerInt(der, r.next)
  const rBig = bytesToBigInt(r.value)
  let sBig = bytesToBigInt(s.value)
  if (sBig > P256_HALF_ORDER) {
    sBig = P256_ORDER - sBig
  }
  const raw = new Uint8Array(64)
  raw.set(bigIntTo32Bytes(rBig), 0)
  raw.set(bigIntTo32Bytes(sBig), 32)
  return raw
}

/**
 * Parse a 65-byte uncompressed SEC1 secp256r1 public key from a WebAuthn
 * SPKI public key buffer (`getPublicKey()`).
 */
export function spkiToSec1Uncompressed(spki: Uint8Array): Uint8Array {
  if (spki.length === 65 && spki[0] === 0x04) {
    return new Uint8Array(spki)
  }
  if (spki.length >= 65) {
    const tail = spki.slice(spki.length - 65)
    if (tail[0] === 0x04) return new Uint8Array(tail)
  }
  throw new Error('Could not extract uncompressed secp256r1 public key from passkey credential')
}

export interface PasskeyCredentialResult {
  credentialId: string // base64url
  rootPubkeyHex: string // 130 hex chars (65-byte uncompressed SEC1)
}

export async function registerCampaignPasskey(options: {
  campaignId: string
  campaignLabel: string
  rpId?: string
}): Promise<PasskeyCredentialResult> {
  if (typeof navigator === 'undefined' || !navigator.credentials?.create) {
    throw new Error('Passkeys (WebAuthn) are not available in this browser.')
  }
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  const userId = new Uint8Array(16)
  crypto.getRandomValues(userId)

  const created = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: {
        name: 'StemProof Campaign Account',
        ...(options.rpId ? { id: options.rpId } : {}),
      },
      user: {
        id: userId,
        name: `campaign-${options.campaignId.slice(0, 8)}@stemproof`,
        displayName: options.campaignLabel.slice(0, 64) || 'Campaign Passkey',
      },
      pubKeyCredParams: [{ alg: -7, type: 'public-key' }], // ES256 / secp256r1
      authenticatorSelection: {
        userVerification: 'preferred',
        residentKey: 'preferred',
      },
      timeout: 60_000,
    },
  })
  if (!created || created.type !== 'public-key') {
    throw new Error('Passkey registration was cancelled.')
  }
  const cred = created as PublicKeyCredential
  const response = cred.response as AuthenticatorAttestationResponse
  const spki = response.getPublicKey?.()
  if (!spki) {
    throw new Error('This authenticator did not return an ES256 public key.')
  }
  const sec1 = spkiToSec1Uncompressed(new Uint8Array(spki))
  return {
    credentialId: base64UrlEncode(new Uint8Array(cred.rawId)),
    rootPubkeyHex: bytesToHex(sec1),
  }
}

export interface WebAuthnAssertionResult {
  authenticatorData: Uint8Array
  clientDataJson: Uint8Array
  signature: Uint8Array // 64-byte raw low-S secp256r1
  challengeNonce: Uint8Array // 32 bytes
}

export async function assertCampaignPasskey(options: {
  credentialId: string
  payloadHash: Uint8Array // 32-byte Soroban signature_payload
  rpId?: string
}): Promise<WebAuthnAssertionResult> {
  if (typeof navigator === 'undefined' || !navigator.credentials?.get) {
    throw new Error('Passkeys (WebAuthn) are not available in this browser.')
  }
  if (options.payloadHash.length !== 32) {
    throw new Error('Passkey payload hash must be 32 bytes.')
  }
  const challengeNonce = new Uint8Array(32)
  crypto.getRandomValues(challengeNonce)

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: options.payloadHash as BufferSource,
      allowCredentials: [
        {
          id: base64UrlDecode(options.credentialId) as BufferSource,
          type: 'public-key',
        },
      ],
      userVerification: 'preferred',
      ...(options.rpId ? { rpId: options.rpId } : {}),
      timeout: 60_000,
    },
  })
  if (!assertion || assertion.type !== 'public-key') {
    throw new Error('Passkey confirmation was cancelled.')
  }
  const response = (assertion as PublicKeyCredential).response as AuthenticatorAssertionResponse
  const rawSig = derSignatureToLowSRaw(new Uint8Array(response.signature))
  return {
    authenticatorData: new Uint8Array(response.authenticatorData),
    clientDataJson: new Uint8Array(response.clientDataJSON),
    signature: rawSig,
    challengeNonce,
  }
}

export function normalizeDelegatePubkeyHex(input: string): string {
  const trimmed = input.trim()
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) return trimmed.toLowerCase()
  if (StrKey.isValidEd25519PublicKey(trimmed)) {
    return bytesToHex(StrKey.decodeEd25519PublicKey(trimmed))
  }
  throw new Error('Enter a valid Ed25519 G-address or 64-char hex public key.')
}

export function delegatePubkeyToGAddress(pubkeyHex: string): string {
  const clean = normalizeDelegatePubkeyHex(pubkeyHex)
  return StrKey.encodeEd25519PublicKey(Buffer.from(clean, 'hex'))
}

export function encodeDelegateGrantScVal(grant: {
  active: boolean
  role: SmartAccountRole
  maxPerOrder: bigint
  spent: bigint
  cap: bigint
  expiresAtSec: bigint
  requiredRightsMask: number
  nonce: bigint
  humanApprovalRequiredForPrivate: boolean
}): xdr.ScVal {
  const entries = [
    ['active', nativeToScVal(grant.active, { type: 'bool' })],
    ['cap', nativeToScVal(grant.cap, { type: 'i128' })],
    ['expires_at', nativeToScVal(grant.expiresAtSec, { type: 'u64' })],
    ['max_per_order', nativeToScVal(grant.maxPerOrder, { type: 'i128' })],
    ['nonce', nativeToScVal(grant.nonce, { type: 'u64' })],
    ['require_human_for_private', nativeToScVal(grant.humanApprovalRequiredForPrivate, { type: 'bool' })],
    ['required_rights_mask', nativeToScVal(grant.requiredRightsMask >>> 0, { type: 'u32' })],
    ['role', nativeToScVal(grant.role === 'supervisor_agent' ? 1 : 0, { type: 'u32' })],
    ['spent', nativeToScVal(grant.spent, { type: 'i128' })],
  ] as const
  return xdr.ScVal.scvMap(
    entries.map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  )
}

export function encodeBudgetPolicyScVal(policy: {
  cap: bigint
  spent: bigint
  maxPerOrder: bigint
}): xdr.ScVal {
  const entries = [
    ['cap', nativeToScVal(policy.cap, { type: 'i128' })],
    ['max_per_order', nativeToScVal(policy.maxPerOrder, { type: 'i128' })],
    ['spent', nativeToScVal(policy.spent, { type: 'i128' })],
  ] as const
  return xdr.ScVal.scvMap(
    entries.map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  )
}

export function encodeDelegateAccountSignature(params: {
  delegatePubkeyHex: string
  signature: Uint8Array
  nonce: bigint
}): xdr.ScVal {
  const inner = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('delegate_pubkey'),
      val: xdr.ScVal.scvBytes(Buffer.from(normalizeDelegatePubkeyHex(params.delegatePubkeyHex), 'hex')),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('nonce'),
      val: nativeToScVal(params.nonce, { type: 'u64' }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('signature'),
      val: xdr.ScVal.scvBytes(Buffer.from(params.signature)),
    }),
  ])
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Delegate'), inner])
}

export function encodePasskeyAccountSignature(assertion: WebAuthnAssertionResult): xdr.ScVal {
  const inner = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('authenticator_data'),
      val: xdr.ScVal.scvBytes(Buffer.from(assertion.authenticatorData)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('challenge_nonce'),
      val: xdr.ScVal.scvBytes(Buffer.from(assertion.challengeNonce)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('client_data_json'),
      val: xdr.ScVal.scvBytes(Buffer.from(assertion.clientDataJson)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('signature'),
      val: xdr.ScVal.scvBytes(Buffer.from(assertion.signature)),
    }),
  ])
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Passkey'), inner])
}

export interface OnChainBudget {
  cap: bigint
  spent: bigint
  maxPerOrder: bigint
}

export interface OnChainDelegate {
  active: boolean
  role: SmartAccountRole
  maxPerOrder: bigint
  spent: bigint
  cap: bigint
  expiresAt: bigint
  requiredRightsMask: number
  nonce: bigint
  humanApprovalRequiredForPrivate: boolean
}

export interface OnChainCampaignInfo {
  rootPubkeyHex: string
  credentialId: string
  campaignId: string
  expiresAt: bigint
}

export async function readOnChainBudget(
  contractId: string,
  assetContractId: string,
  profile: Profile,
): Promise<OnChainBudget | null> {
  if (!StrKey.isValidContract(contractId) || !StrKey.isValidContract(assetContractId)) return null
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const contract = new Contract(contractId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(contract.call('get_budget', new Address(assetContractId).toScVal()))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error('Could not read on-chain smart account budget.')
  }
  const value = sim.result.retval
  if (value.type === 'scvVoid') return null
  const decoded = scValToNative(value) as { cap: bigint; spent: bigint; max_per_order: bigint }
  return {
    cap: BigInt(decoded.cap),
    spent: BigInt(decoded.spent),
    maxPerOrder: BigInt(decoded.max_per_order),
  }
}

export async function readOnChainCampaignInfo(
  contractId: string,
  profile: Profile,
): Promise<OnChainCampaignInfo | null> {
  if (!StrKey.isValidContract(contractId)) return null
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const contract = new Contract(contractId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(contract.call('get_campaign_info'))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error('Could not read on-chain smart account campaign info.')
  }
  const value = sim.result.retval
  if (value.type === 'scvVoid') return null
  const decoded = scValToNative(value) as {
    root_passkey: Uint8Array
    credential_id: Uint8Array
    campaign_id: Uint8Array
    expires_at: bigint | number | string
  }
  const rootBytes = new Uint8Array(decoded.root_passkey)
  const campaignBytes = new Uint8Array(decoded.campaign_id)
  const credBytes = new Uint8Array(decoded.credential_id)
  if (rootBytes.length !== 65 || campaignBytes.length !== 32 || credBytes.length === 0) {
    throw new Error('On-chain campaign info returned malformed fields.')
  }
  return {
    rootPubkeyHex: bytesToHex(rootBytes),
    credentialId: base64UrlEncode(credBytes),
    campaignId: bytesToHex(campaignBytes),
    expiresAt: BigInt(decoded.expires_at),
  }
}

export async function readOnChainDelegate(
  contractId: string,
  delegatePubkey: string,
  profile: Profile,
): Promise<OnChainDelegate | null> {
  if (!StrKey.isValidContract(contractId)) return null
  const pubkeyHex = normalizeDelegatePubkeyHex(delegatePubkey)
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const contract = new Contract(contractId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(contract.call('get_delegate', xdr.ScVal.scvBytes(Buffer.from(pubkeyHex, 'hex'))))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error('Could not read on-chain delegate grant.')
  }
  const value = sim.result.retval
  if (value.type === 'scvVoid') return null
  const decoded = scValToNative(value) as {
    active: boolean
    role: number
    max_per_order: bigint
    spent: bigint
    cap: bigint
    expires_at: bigint
    required_rights_mask: number
    nonce: bigint
    require_human_for_private: boolean
  }
  return {
    active: Boolean(decoded.active),
    role: decoded.role === 1 ? 'supervisor_agent' : 'editor',
    maxPerOrder: BigInt(decoded.max_per_order),
    spent: BigInt(decoded.spent),
    cap: BigInt(decoded.cap),
    expiresAt: BigInt(decoded.expires_at),
    requiredRightsMask: Number(decoded.required_rights_mask),
    nonce: BigInt(decoded.nonce),
    humanApprovalRequiredForPrivate: Boolean(decoded.require_human_for_private),
  }
}

/**
 * Create a lightweight CAP-0071 delegate wallet adapter backed by a classic
 * Ed25519 keypair scoped to a deployed CampaignSmartAccount contract.
 */
export function createDelegateWallet(options: {
  smartAccountContractId: string
  delegateKeypair: Keypair
  delegateRecord: Pick<SmartAccountDelegateRecord, 'id' | 'active' | 'expiresAt' | 'maxPerOrder' | 'budgetCap' | 'spent' | 'nonce'>
  networkPassphrase: string
  balanceLoader?: () => Promise<string | null>
}): PayoutWallet & { smartAccountContractId: string; delegateId: string } {
  const { smartAccountContractId, delegateKeypair, delegateRecord } = options
  if (!StrKey.isValidContract(smartAccountContractId)) {
    throw new CheckoutError('UntrustedNetwork')
  }
  const delegateAddress = delegateKeypair.publicKey()
  const signMessage = async (message: string) =>
    Buffer.from(delegateKeypair.sign(Buffer.from(message))).toString('hex')
  const signWithDelegate = (envelopeXdr: string, passphrase: string) => {
    if (!delegateRecord.active) {
      throw new Error(SMART_ACCOUNT_ERROR_MESSAGES[9]!)
    }
    if (Date.parse(delegateRecord.expiresAt) <= Date.now()) {
      throw new Error(SMART_ACCOUNT_ERROR_MESSAGES[10]!)
    }
    const tx = TransactionBuilder.fromXDR(envelopeXdr, passphrase)
    if (!('signatures' in tx)) throw new CheckoutError('ChangedTransaction')
    tx.sign(delegateKeypair)
    return tx.toXDR()
  }
  const baseWallet: Wallet = {
    account: delegateAddress,
    walletId: 'session',
    walletName: `Campaign Delegate (${smartAccountContractId.slice(0, 6)}…)`,
    async sign(envelopeXdr) {
      return signWithDelegate(envelopeXdr, options.networkPassphrase)
    },
    async disconnect() {},
  }
  return {
    ...baseWallet,
    smartAccountContractId,
    delegateId: delegateRecord.id,
    signMessage,
    async signApproval(action, digest) {
      if (!/^[a-f0-9]{64}$/.test(digest)) throw new CheckoutError('WalletRefused')
      return signMessage(`StemProof: ${action}\n${digest}`)
    },
    async signContractTx(envelopeXdr, passphrase) {
      if (passphrase !== options.networkPassphrase) throw new CheckoutError('UntrustedNetwork')
      return signWithDelegate(envelopeXdr, passphrase)
    },
    async balance() {
      if (options.balanceLoader) return options.balanceLoader()
      const remaining = BigInt(delegateRecord.budgetCap) - BigInt(delegateRecord.spent)
      return (remaining > 0n ? remaining : 0n).toString()
    },
    async funded() {
      return BigInt(delegateRecord.budgetCap) - BigInt(delegateRecord.spent) > 0n
    },
  }
}
