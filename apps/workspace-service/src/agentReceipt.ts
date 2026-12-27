import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { FeeBumpTransaction, StrKey, Transaction, TransactionBuilder, scValToNative } from '@stellar/stellar-sdk'
import * as wasm from '../../../generated/stemproof.js'
import { CATALOG, type Profile } from '../../../packages/stellar/src/deployment.ts'
import { TESTNET_TRUST } from '../../../packages/stellar/src/identity.ts'
import { agentTermsDigest } from '../../../packages/stellar/src/smartAccountTx.ts'
import type { X402Challenge } from './agentPay.ts'

const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url))
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const json = (value: unknown) => Buffer.from(JSON.stringify(value))

export function unwrapSettlementEnvelope(envelope: string, txHash: string, passphrase: string): Transaction {
  const outer = TransactionBuilder.fromXDR(envelope, passphrase)
  if (hex(outer.hash()) !== txHash) throw Error('WRONG_ORDER')
  if (outer instanceof FeeBumpTransaction) {
    if (outer.signatures.length === 0 || !/^\d+$/.test(outer.fee) || BigInt(outer.fee) <= 0n) {
      throw Error('WRONG_ORDER')
    }
    return outer.innerTransaction
  }
  if (outer instanceof Transaction) return outer
  throw Error('WRONG_ORDER')
}

/** Rebuild the order from the collector's public envelope. The Rust
 * verifier independently matches it against the certified transaction set. */
export function verifyAgentReceipt(
  envelope: string, txHash: string, ledger: number, bundle: Buffer,
  smartAccount: string, delegatePubkey: string, campaignId: string, challenge: X402Challenge,
  profile: Profile = CATALOG,
) {
  const tx = unwrapSettlementEnvelope(envelope, txHash, profile.networkPassphrase)
  const op = tx.operations[0]
  if (op?.type !== 'invokeHostFunction' || op.func.type !== 'hostFunctionTypeInvokeContract') throw Error('WRONG_ORDER')
  const credentials = op.auth?.[0]?.credentials
  if (!credentials?.value || !('signature' in credentials.value)) throw Error('INVALID_AUTH')
  const [kind, auth] = scValToNative(credentials.value.signature)
  if (kind !== 'Delegate' || hex(auth.delegate_pubkey) !== delegatePubkey) throw Error('WRONG_DELEGATE')
  const args = op.func.invokeContract.args
  const rows = scValToNative(args[4]!) as Array<{
    slot: number; source: Uint8Array; musician: Uint8Array; payee: string; terms: Uint8Array
    price: bigint; min_price: bigint; valid_from: bigint; valid_until: bigint; use_code: number
    allowed_flags: number; granted_flags: number; agreement_digest: Uint8Array; grant_signature: Uint8Array
  }>
  if (!rows.length || rows.length > 16) throw Error('INVALID_ITEMS')
  const { networkId, checkout, nativeSac, epoch, networkPassphrase, deploymentWasmHash, protocol } = profile
  if (challenge.networkId !== networkId || challenge.epoch !== epoch || challenge.checkout !== checkout || challenge.asset !== nativeSac ||
      challenge.payee !== rows[0]!.payee ||
      challenge.amountUnits !== String(rows.reduce((sum, row) => sum + BigInt(row.price), 0n)) ||
      challenge.requiredRightsMask !== rows.reduce((flags, row) => flags & row.granted_flags, 1023)) throw Error('CHALLENGE_MISMATCH')
  const order = {
    networkId, checkout, nativeSac, asset: challenge.asset,
    // The verifier's Address<false> wire type carries the raw payer bytes as
    // a G-address. It resolves the C-address from the signed authorization.
    payer: StrKey.encodeEd25519PublicKey(StrKey.decodeContract(smartAccount)),
    orderId: hex(scValToNative(args[1]!)),
    items: rows.map(item => ({
      slot: item.slot, source: hex(item.source), musician: hex(item.musician), payee: item.payee,
      terms: hex(item.terms), price: String(item.price), minPrice: String(item.min_price),
      validFrom: String(item.valid_from), validUntil: String(item.valid_until), useCode: item.use_code,
      allowedFlags: item.allowed_flags, grantedFlags: item.granted_flags,
      agreementDigest: hex(item.agreement_digest), grantSignature: hex(item.grant_signature),
    })),
  }
  if (order.items.some(item => item.terms !== agentTermsDigest(campaignId, order.orderId, item.source))) {
    throw Error('CAMPAIGN_MISMATCH')
  }
  const policy = {
    schema: 'stemproof/policy/2', networkPassphrase, epoch, checkout, nativeSac, deploymentWasmHash,
    firstLedger: profile.firstLedger, lastLedger: ledger, protocol, allowedAssets: [nativeSac],
    validatorFileSha256: TESTNET_TRUST.validatorFileSha256, issuedAt: String(Math.floor(Date.now() / 1000)), signers: [],
  }
  const policyId = createHash('sha256').update(json(policy)).digest('hex')
  const result = JSON.parse(wasm.verifyPublicSettlement(json(order), epoch, txHash, bundle,
    json({ ...policy, policyId }), validators, true))
  if (result.ledger !== ledger || result.orderDigest !== challenge.orderDigest) throw Error('WRONG_ORDER')
  if (challenge.items && (order.items.length !== challenge.items.length || order.items.some((item, index) => {
    const line = challenge.items![index]!
    return item.source !== line.source || item.price !== line.price || item.payee !== line.payee
  }))) throw Error('CHALLENGE_MISMATCH')
  return order.items
}
