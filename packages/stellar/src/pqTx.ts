import {
  hash,
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { orderAsset, payoutTarget } from './assets.ts'
import { CATALOG, confidentialProfile, HISTORICAL_COMPLIANCE, HISTORICAL_CONFIDENTIAL } from './deployment.ts'
import { feePolicyFor } from './feePolicy.ts'
import { checkNetwork, rpcServer, type Profile } from './network.ts'
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES } from './pqKeys.ts'
import type { PayoutWallet } from './wallet.ts'

export interface StandingItemV4Input {
  slot: number
  musician: string
  payee: string
  source: string
  minPrice: string
  allowedFlags: number
  useCode: number
  validFrom: string
  validUntil: string
  agreementDigest: string
  grantSignature: string
  price: string
  grantedFlags: number
  terms: string
  payeeMuxId?: string | null
  pqKeyId?: string | null
  inlinePqIndex?: number
  inlinePqPublicKey?: string | null
  pqSig?: string | null
  walletPqBindingSig?: string | null
}

export interface PurchaseV4Input {
  inlinePqKeys?: string[]
  networkId: string
  checkout: string
  nativeSac: string
  asset?: string
  payer: string
  orderId: string
  items: StandingItemV4Input[]
}

export interface RegisterPqKeyResult {
  txHash: string
  ledger: number
  keyId: string
  feeStroops: string
  contractId: string
}

function exactBytes(hex: string, length: number, label: string): Buffer {
  if ((length === PQ_PUBLIC_KEY_BYTES || length === PQ_SIGNATURE_BYTES) && hex.startsWith('b64:')) {
    const bytes = Buffer.from(hex.slice(4), 'base64')
    if (bytes.length !== length || 'b64:' + bytes.toString('base64') !== hex) throw Error('Invalid ' + label)
    return bytes
  }
  if (!/^[a-f0-9]+$/i.test(hex) || hex.length !== length * 2) {
    throw new Error(`Invalid ${label} length.`)
  }
  return Buffer.from(hex, 'hex')
}

function scOption<T>(value: T | null | undefined, encode: (v: T) => xdr.ScVal): xdr.ScVal {
  if (value === null || value === undefined) return xdr.ScVal.scvVoid()
  return encode(value)
}

function scMapEntry(key: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })
}

export function buildRegisterPqKeyOperation(
  owner: string,
  publicKey: Uint8Array,
  popSig: Uint8Array,
  contractId: string = CATALOG.checkout,
): xdr.Operation {
  if (!StrKey.isValidEd25519PublicKey(owner)) {
    throw new Error('Invalid owner Stellar address.')
  }
  if (publicKey.length !== PQ_PUBLIC_KEY_BYTES) {
    throw new Error('ML-DSA-44 public key must be 1,312 bytes.')
  }
  if (popSig.length !== PQ_SIGNATURE_BYTES) {
    throw new Error('ML-DSA-44 proof-of-possession signature must be 2,420 bytes.')
  }
  const contract = new Contract(contractId)
  return contract.call(
    'register_pq_key',
    new Address(owner).toScVal(),
    xdr.ScVal.scvBytes(Buffer.from(publicKey)),
    xdr.ScVal.scvBytes(Buffer.from(popSig)),
  )
}

export function buildRegisterPqKeyTx(
  account: Account,
  owner: string,
  publicKey: Uint8Array,
  popSig: Uint8Array,
  profile: Profile = CATALOG,
) {
  const policy = feePolicyFor(profile.network)
  const op = buildRegisterPqKeyOperation(owner, publicKey, popSig, profile.checkout)
  return new TransactionBuilder(account, {
    fee: String(policy.inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(300)
    .build()
}

export async function readOnChainPqKey(
  owner: string,
  keyIdHex: string,
  profile: Profile = CATALOG,
): Promise<string | null> {
  if (!StrKey.isValidEd25519PublicKey(owner)) return null
  if (!/^[a-f0-9]{64}$/i.test(keyIdHex)) return null
  const server = rpcServer(profile)
  await checkNetwork(server, profile)
  const contract = new Contract(profile.checkout)
  const source = new Account(owner, '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(
      contract.call(
        'get_pq_key',
        new Address(owner).toScVal(),
        xdr.ScVal.scvBytes(Buffer.from(keyIdHex, 'hex')),
      ),
    )
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error('Could not read on-chain PQ key.')
  }
  const value = sim.result.retval
  if (value.type === 'scvVoid') return null
  const decoded = scValToNative(value)
  if (decoded instanceof Uint8Array || Buffer.isBuffer(decoded)) {
    const hex = Buffer.from(decoded).toString('hex')
    return hex.length === PQ_PUBLIC_KEY_BYTES * 2 ? hex : null
  }
  return null
}

export async function simulateRegisterPqKeyFee(
  owner: string,
  publicKey: Uint8Array,
  popSig: Uint8Array,
  profile: Profile = CATALOG,
): Promise<{ feeStroops: string; assembledXdr: string; txHash: string }> {
  const server = rpcServer(profile)
  await checkNetwork(server, profile)
  const account = await server.getAccount(owner)
  const tx = buildRegisterPqKeyTx(account, owner, publicKey, popSig, profile)
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(sim.error || 'Simulation failed for register_pq_key.')
  }
  if ('restorePreamble' in sim && sim.restorePreamble) {
    throw new Error('Contract storage requires restoration before PQ key registration.')
  }
  const built = rpc.assembleTransaction(tx, sim).build()
  const policy = feePolicyFor(profile.network)
  if (BigInt(built.fee) > policy.maxCombinedFeeStroops) {
    throw new Error(`Estimated fee ${built.fee} exceeds ceiling ${policy.maxCombinedFeeStroops}.`)
  }
  return {
    feeStroops: String(built.fee),
    assembledXdr: built.toXDR(),
    txHash: Buffer.from(built.hash()).toString('hex'),
  }
}

export async function submitRegisterPqKey(
  wallet: PayoutWallet,
  publicKey: Uint8Array,
  popSig: Uint8Array,
  profile: Profile = CATALOG,
  onStatus?: (message: string) => void,
): Promise<RegisterPqKeyResult> {
  const owner = wallet.account
  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet and estimating fee…')
  const { feeStroops, assembledXdr, txHash } = await simulateRegisterPqKeyFee(
    owner,
    publicKey,
    popSig,
    profile,
  )
  onStatus?.('Approve the ML-DSA-44 key registration transaction in your wallet…')
  if (!wallet.signContractTx) {
    throw new Error(
      'This wallet adapter does not expose register_pq_key signing yet. Use the Testnet session wallet or continue with inline fallback (CAP-0073).',
    )
  }
  const signedXdr = await wallet.signContractTx(assembledXdr, profile.networkPassphrase)
  const signed = TransactionBuilder.fromXDR(signedXdr, profile.networkPassphrase)
  if (!('signatures' in signed) || signed.signatures.length === 0) {
    throw new Error('Wallet returned an unsigned transaction.')
  }
  const signedHash = Buffer.from(signed.hash()).toString('hex')
  if (signedHash !== txHash) {
    throw new Error('Wallet modified the transaction before signing.')
  }
  const sig = signed.signatures[0]
  if (!sig || !Keypair.fromPublicKey(owner).verify(signed.hash(), sig.signature)) {
    throw new Error('Invalid wallet signature for register_pq_key.')
  }
  onStatus?.('Submitting registration to Stellar Testnet…')
  const sent = await server.sendTransaction(signed)
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
    throw new Error(`Transaction rejected (${sent.status}).`)
  }
  onStatus?.('Waiting for ledger confirmation…')
  for (let i = 0; i < 45; i++) {
    const result = await server.getTransaction(txHash)
    if (result.status === 'NOT_FOUND') {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      continue
    }
    if (result.status !== 'SUCCESS') {
      throw new Error(`Transaction failed on-chain (${result.status}).`)
    }
    const keyId = result.returnValue
      ? Buffer.from(scValToNative(result.returnValue) as Uint8Array).toString('hex')
      : ''
    onStatus?.('Confirming on-chain get_pq_key readback…')
    const readback = await readOnChainPqKey(owner, keyId, profile)
    if (!readback || readback !== Buffer.from(publicKey).toString('hex')) {
      throw new Error('On-chain get_pq_key readback did not match registered key.')
    }
    return {
      txHash,
      ledger: result.ledger,
      keyId,
      feeStroops,
      contractId: profile.checkout,
    }
  }
  throw new Error(`Transaction ${txHash} is still pending. Check status before retrying.`)
}

export function encodeCheckoutV4(p: PurchaseV4Input, profile: Profile = CATALOG, transfer?: Uint8Array, proof?: Uint8Array) {
  if (
    p.networkId !== profile.networkId ||
    p.checkout !== profile.checkout ||
    p.nativeSac !== profile.nativeSac
  ) {
    throw new Error('Checkout v4 purchase does not match enrolled deployment.')
  }
  if (!StrKey.isValidEd25519PublicKey(p.payer) || p.items.length < 1 || p.items.length > 16) {
    throw new Error('Invalid checkout v4 payer or item count.')
  }
  const isLegacyConfidential = profile.epoch === HISTORICAL_CONFIDENTIAL.epoch
  const isLegacyCompliance = profile.epoch === HISTORICAL_COMPLIANCE.epoch
  const supportsConfidential = 'confidential' in profile || isLegacyConfidential || isLegacyCompliance
  if (proof || transfer || isLegacyConfidential || isLegacyCompliance) {
    const x = p.items[0]
    const modeOk = isLegacyCompliance
      ? !!proof
      : isLegacyConfidential
        ? !proof
        : supportsConfidential && !!transfer
    if (!modeOk || (proof && (isLegacyCompliance
          ? proof.length !== 708
          : proof.length !== 1220 || Buffer.from(proof.subarray(0, 4)).toString('hex') !== '5a4b504c' ||
            Buffer.from(proof.subarray(4, 36)).toString('hex') !== CATALOG.zkVkHash)) || p.asset !== confidentialProfile.assetContract || p.items.length !== 1 ||
        !x || x.price !== '0' || x.minPrice !== '0' || !(x.allowedFlags & 1024) ||
        x.terms !== p.orderId || !transfer || transfer.length > 32768 ||
        Buffer.from(hash(transfer)).toString('hex') !== p.orderId)
      throw Error('Invalid confidential transfer.')
  }
  const unified = 'multiAsset' in profile || !!transfer
  const asset = transfer ? {contractId:confidentialProfile.assetContract} : orderAsset(p)
  if (!unified && (asset.contractId !== p.nativeSac || p.items.some(i => i.payeeMuxId != null))) {
    throw Error('This checkout does not support the requested asset or treasury.')
  }
  // Saved orders carry the same indexed table as the offline Rust verifier.
  // Never reorder that table when rebuilding a reviewed transaction.
  if (p.inlinePqKeys && (p.inlinePqKeys.length > p.items.length ||
      new Set(p.inlinePqKeys).size !== p.inlinePqKeys.length ||
      p.inlinePqKeys.some((_, index) => !p.items.some(i => i.inlinePqIndex === index)))) {
    throw Error('Invalid inline key table.')
  }
  const inlineKeys = (p.inlinePqKeys ?? []).map(key => exactBytes(key, PQ_PUBLIC_KEY_BYTES, 'inline ML-DSA-44 public key'))
  const inlineMap = new Map<string, number>()

  const encodedItems = p.items.map((item, slot) => {
    if (item.slot !== slot) {
      throw new Error('Invalid slot order or payee address.')
    }
    let inlineIndex = item.inlinePqIndex ?? null
    if (inlineIndex !== null) {
      const key = inlineKeys[inlineIndex]
      if (!Number.isInteger(inlineIndex) || !key || !p.inlinePqKeys ||
          Buffer.from(hash(key)).toString('hex') !== item.pqKeyId)
        throw Error('Invalid inline key reference.')
    }
    if (item.inlinePqPublicKey) {
      if (p.inlinePqKeys) throw Error('Conflicting inline key representations.')
      const normalized = item.inlinePqPublicKey.toLowerCase()
      const keyBuf = exactBytes(normalized, PQ_PUBLIC_KEY_BYTES, 'inline ML-DSA-44 public key')
      const existing = inlineMap.get(normalized)
      if (existing !== undefined) {
        inlineIndex = existing
      } else {
        inlineIndex = inlineKeys.length
        inlineMap.set(normalized, inlineIndex)
        inlineKeys.push(keyBuf)
      }
    }
    if ((item.pqKeyId != null) !== (item.pqSig != null) ||
        (inlineIndex !== null) !== (item.walletPqBindingSig != null) ||
        (inlineIndex !== null && !item.pqKeyId)) throw Error('Incomplete hybrid grant.')
    // Soroban contracttype struct map entries sorted alphabetically by field name.
    const fields = [
      scMapEntry(
        'agreement_digest',
        xdr.ScVal.scvBytes(exactBytes(item.agreementDigest, 32, 'agreementDigest')),
      ),
      scMapEntry('allowed_flags', nativeToScVal(item.allowedFlags, { type: 'u32' })),
      scMapEntry(
        'grant_signature',
        xdr.ScVal.scvBytes(exactBytes(item.grantSignature, 64, 'grantSignature')),
      ),
      scMapEntry('granted_flags', nativeToScVal(item.grantedFlags, { type: 'u32' })),
      scMapEntry('inline_pq_index', scOption(inlineIndex, (v) => nativeToScVal(v, { type: 'u32' }))),
      scMapEntry('min_price', nativeToScVal(BigInt(item.minPrice), { type: 'u64' })),
      scMapEntry('musician', xdr.ScVal.scvBytes(exactBytes(item.musician, 32, 'musician'))),
      scMapEntry('payee', new Address(payoutTarget(item.payee, item.payeeMuxId).base).toScVal()),
      scMapEntry(
        'payee_mux_id',
        scOption(item.payeeMuxId, (v) => nativeToScVal(BigInt(v), { type: 'u64' })),
      ),
      scMapEntry(
        'pq_key_id',
        scOption(item.pqKeyId, (v) => xdr.ScVal.scvBytes(exactBytes(v, 32, 'pqKeyId'))),
      ),
      scMapEntry(
        'pq_sig',
        scOption(item.pqSig, (v) => xdr.ScVal.scvBytes(exactBytes(v, PQ_SIGNATURE_BYTES, 'pqSig'))),
      ),
      scMapEntry('price', nativeToScVal(BigInt(item.price), { type: 'u64' })),
      scMapEntry('slot', nativeToScVal(slot, { type: 'u32' })),
      scMapEntry('source', xdr.ScVal.scvBytes(exactBytes(item.source, 32, 'source'))),
      scMapEntry('terms', xdr.ScVal.scvBytes(exactBytes(item.terms, 32, 'terms'))),
      scMapEntry('use_code', nativeToScVal(item.useCode, { type: 'u32' })),
      scMapEntry('valid_from', nativeToScVal(BigInt(item.validFrom), { type: 'u64' })),
      scMapEntry('valid_until', nativeToScVal(BigInt(item.validUntil), { type: 'u64' })),
      scMapEntry(
        'wallet_pq_binding_sig',
        scOption(item.walletPqBindingSig, (v) =>
          xdr.ScVal.scvBytes(exactBytes(v, 64, 'walletPqBindingSig')),
        ),
      ),
    ]
    return xdr.ScVal.scvMap(fields)
  })

  const op = Operation.invokeContractFunction({
    contract: profile.checkout,
    function: 'checkout_v4',
    args: [
      new Address(p.payer).toScVal(),
      xdr.ScVal.scvBytes(exactBytes(p.orderId, 32, 'orderId')),
      ...(unified ? [new Address(asset.contractId).toScVal(), xdr.ScVal.scvU32(proof ? 2 : transfer ? 1 : 0)] : []),
      xdr.ScVal.scvVec(encodedItems),
      xdr.ScVal.scvVec(inlineKeys.map((k) => xdr.ScVal.scvBytes(k))),
      ...(unified ? [transfer ? xdr.ScVal.scvBytes(transfer) : xdr.ScVal.scvVoid(), proof ? xdr.ScVal.scvBytes(proof) : xdr.ScVal.scvVoid()] : []),
    ],
  })
  return { operation: op, inlineKeyCount: inlineKeys.length }
}
