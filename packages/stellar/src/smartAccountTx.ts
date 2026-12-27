import { Buffer } from 'buffer'
import {
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { ARRANGEMENT_V4_PQ, ARRANGEMENT_V4_SA } from './deployment.ts'
import { feePolicyFor } from './feePolicy.ts'
import { rpcServer, verifiedNetworkHead, type Profile } from './network.ts'
import {
  assertCampaignPasskey,
  base64UrlDecode,
  encodeBudgetPolicyScVal,
  encodeDelegateAccountSignature,
  encodeDelegateGrantScVal,
  encodePasskeyAccountSignature,
  normalizeDelegatePubkeyHex,
  readOnChainBudget,
  readOnChainDelegate,
  type SmartAccountRole,
} from './smartAccountWallet.ts'
import { signWithDelegateKey } from './delegateKeystore.ts'
import type { PayoutWallet } from './wallet.ts'

export const SMART_ACCOUNT_WASM_HASH =
  '9b9857140d51a5dd6b8a9e890bbc7bd50747a07d25da26a0718c82e83854bc3f'

function exactHex(value: string, expectedBytes: number, label: string): Buffer {
  const clean = value.trim().toLowerCase()
  if (!/^[a-f0-9]+$/.test(clean) || clean.length !== expectedBytes * 2) {
    throw new Error(`Invalid ${label} hex length.`)
  }
  return Buffer.from(clean, 'hex')
}

export function computeSorobanAuthPayload(
  networkIdHex: string,
  creds: xdr.SorobanAddressCredentials,
  invocation: xdr.SorobanAuthorizedInvocation,
  isV2: boolean,
): Uint8Array {
  const networkId = exactHex(networkIdHex, 32, 'networkId')
  const preimage = isV2
    ? xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
        new xdr.HashIdPreimageSorobanAuthorizationWithAddress({
          networkId,
          address: creds.address,
          nonce: creds.nonce,
          signatureExpirationLedger: creds.signatureExpirationLedger,
          invocation,
        }),
      )
    : xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
        new xdr.HashIdPreimageSorobanAuthorization({
          networkId,
          nonce: creds.nonce,
          signatureExpirationLedger: creds.signatureExpirationLedger,
          invocation,
        }),
      )
  return hash(Buffer.from(preimage.toXDR()))
}

/**
 * Attach custom smart-account authorization signatures to both legacy
 * `sorobanCredentialsAddress` and Protocol 30 `sorobanCredentialsAddressV2` entries.
 */
export async function attachSmartAccountAuth(
  assembled: ReturnType<TransactionBuilder['build']>,
  smartAccountId: string,
  networkIdHex: string,
  expirationLedger: number,
  signPayload: (payloadHash: Uint8Array) => Promise<xdr.ScVal>,
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const op = assembled.operations[0]
  if (!op || op.type !== 'invokeHostFunction') return []
  const auths = op.auth ?? []
  const updated: xdr.SorobanAuthorizationEntry[] = []
  for (const entry of auths) {
    const type = entry.credentials.type
    const isV2 = type === 'sorobanCredentialsAddressV2'
    if (type !== 'sorobanCredentialsAddress' && !isV2) {
      updated.push(entry)
      continue
    }
    const creds = isV2
      ? entry.credentials.addressV2
      : entry.credentials.address
    if (Address.fromScAddress(creds.address).toString() !== smartAccountId) {
      updated.push(entry)
      continue
    }
    const withExp = new xdr.SorobanAddressCredentials({
      address: creds.address,
      nonce: creds.nonce,
      signatureExpirationLedger: expirationLedger,
      signature: xdr.ScVal.scvVoid(),
    })
    const payload = computeSorobanAuthPayload(networkIdHex, withExp, entry.rootInvocation, isV2)
    const sig = await signPayload(payload)
    const signedCreds = new xdr.SorobanAddressCredentials({
      address: creds.address,
      nonce: creds.nonce,
      signatureExpirationLedger: expirationLedger,
      signature: sig,
    })
    updated.push(
      new xdr.SorobanAuthorizationEntry({
        credentials: isV2
          ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(signedCreds)
          : xdr.SorobanCredentials.sorobanCredentialsAddress(signedCreds),
        rootInvocation: entry.rootInvocation,
      }),
    )
  }
  return updated
}

type PaymentJournal = {
  register: (hash: string) => Promise<void>
  beforeSend: (hash: string) => Promise<void>
  rejected: (hash: string) => Promise<unknown>
}

async function signVerifyAndSend(
  wallet: PayoutWallet,
  server: rpc.Server,
  tx: ReturnType<TransactionBuilder['build']>,
  profile: Profile,
  onStatus?: (message: string) => void,
  journal?: PaymentJournal,
): Promise<{ txHash: string; ledger: number; returnValue?: xdr.ScVal }> {
  if (!wallet.signContractTx) {
    throw new Error(
      'This wallet adapter does not expose Soroban contract signing yet. Use the Testnet session wallet or Freighter / Varial.',
    )
  }
  const expectedHash = Buffer.from(tx.hash()).toString('hex')
  const policy = feePolicyFor(profile.network)
  if (BigInt(tx.fee) > policy.maxCombinedFeeStroops) {
    throw new Error(`Estimated fee ${tx.fee} exceeds ceiling ${policy.maxCombinedFeeStroops}.`)
  }
  await journal?.register(expectedHash)
  onStatus?.('Approve the Testnet transaction in your wallet…')
  const signedXdr = await wallet.signContractTx(tx.toXDR(), profile.networkPassphrase)
  const signed = TransactionBuilder.fromXDR(signedXdr, profile.networkPassphrase)
  if (!('signatures' in signed) || signed.signatures.length === 0) {
    throw new Error('Wallet returned an unsigned transaction.')
  }
  if (Buffer.from(signed.hash()).toString('hex') !== expectedHash) {
    throw new Error('Wallet modified the transaction before signing.')
  }
  const sig = signed.signatures[0]
  if (!sig || !Keypair.fromPublicKey(wallet.account).verify(signed.hash(), sig.signature)) {
    throw new Error('Invalid wallet signature.')
  }
  onStatus?.('Submitting to Stellar Testnet…')
  await journal?.beforeSend(expectedHash)
  const sent = await server.sendTransaction(signed)
  if (sent.status === 'ERROR') await journal?.rejected(expectedHash)
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
    throw new Error(`Transaction rejected (${sent.status}).`)
  }
  onStatus?.('Waiting for ledger confirmation…')
  for (let i = 0; i < 45; i++) {
    const res = await server.getTransaction(expectedHash)
    if (res.status === 'NOT_FOUND') {
      await new Promise((r) => setTimeout(r, 2000))
      continue
    }
    if (res.status !== 'SUCCESS') {
      await journal?.rejected(expectedHash)
      throw new Error(`Transaction failed on-chain (${res.status}).`)
    }
    return {
      txHash: expectedHash,
      ledger: res.ledger,
      ...(res.returnValue ? { returnValue: res.returnValue } : {}),
    }
  }
  throw new Error(`Transaction ${expectedHash} is still pending confirmation.`)
}

export async function submitDeploySmartAccount(
  wallet: PayoutWallet,
  params: {
    rootPubkeyHex: string
    credentialId: string
    campaignIdHex: string
    expiresAtSec: bigint
    assetContractId: string
    budgetCap: bigint
    maxPerOrder: bigint
    allowedContracts: string[]
    wasmHashHex?: string
  },
  profile: Profile = ARRANGEMENT_V4_PQ,
  onStatus?: (message: string) => void,
): Promise<{ contractId: string; txHash: string; ledger: number }> {
  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet head…')
  await verifiedNetworkHead(server, profile)
  const account = await server.getAccount(wallet.account)
  const wasmHash = exactHex(params.wasmHashHex ?? SMART_ACCOUNT_WASM_HASH, 32, 'wasmHash')
  const salt = Buffer.alloc(32)
  crypto.getRandomValues(salt)

  const constructorArgs = [
    xdr.ScVal.scvBytes(exactHex(params.rootPubkeyHex, 65, 'rootPubkey')),
    xdr.ScVal.scvBytes(Buffer.from(base64UrlDecode(params.credentialId))),
    xdr.ScVal.scvBytes(exactHex(params.campaignIdHex, 32, 'campaignId')),
    nativeToScVal(params.expiresAtSec, { type: 'u64' }),
    xdr.ScVal.scvVec(params.allowedContracts.map((c) => new Address(c).toScVal())),
    xdr.ScVal.scvVec([
      xdr.ScVal.scvVec([
        new Address(params.assetContractId).toScVal(),
        encodeBudgetPolicyScVal({
          cap: params.budgetCap,
          spent: 0n,
          maxPerOrder: params.maxPerOrder,
        }),
      ]),
    ]),
  ]

  const baseTx = new TransactionBuilder(account, {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(
      Operation.createCustomContract({
        address: new Address(wallet.account),
        wasmHash,
        salt,
        constructorArgs,
      }),
    )
    .setTimeout(300)
    .build()

  onStatus?.('Simulating smart-account deployment…')
  const sim = await server.simulateTransaction(baseTx)
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(sim.error || 'Smart-account deployment simulation failed.')
  }
  const built = rpc.assembleTransaction(baseTx, sim).build()
  const confirmed = await signVerifyAndSend(wallet, server, built, profile, onStatus)
  if (!confirmed.returnValue) {
    throw new Error('Deployment confirmed without returning a contract ID.')
  }
  const contractId = String(scValToNative(confirmed.returnValue))
  if (!StrKey.isValidContract(contractId)) {
    throw new Error('Deployment returned an invalid contract address.')
  }
  onStatus?.('Confirming on-chain get_budget readback…')
  const budget = await readOnChainBudget(contractId, params.assetContractId, profile)
  if (!budget || budget.cap !== params.budgetCap) {
    throw new Error('On-chain get_budget readback did not match deployed policy.')
  }
  return { contractId, txHash: confirmed.txHash, ledger: confirmed.ledger }
}

async function submitPasskeyAuthorizedCall(
  wallet: PayoutWallet,
  smartAccountId: string,
  credentialId: string,
  op: xdr.Operation,
  profile: Profile,
  onStatus?: (message: string) => void,
): Promise<{ txHash: string; ledger: number }> {
  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet head…')
  const head = await verifiedNetworkHead(server, profile)
  const account = await server.getAccount(wallet.account)
  const savedSeq = account.sequenceNumber()
  const expirationLedger = head.sequence + 100

  const baseTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(300)
    .build()

  onStatus?.('Simulating contract call…')
  const sim = await server.simulateTransaction(baseTx)
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(sim.error || 'Simulation failed.')
  }
  const assembled = rpc.assembleTransaction(baseTx, sim).build()
  const firstOp = assembled.operations[0]
  if (!firstOp || firstOp.type !== 'invokeHostFunction') {
    throw new Error('Unexpected transaction operation shape.')
  }

  onStatus?.('Confirm with your campaign passkey…')
  const signedAuth = await attachSmartAccountAuth(
    assembled,
    smartAccountId,
    profile.networkId,
    expirationLedger,
    async (payloadHash) => {
      const assertion = await assertCampaignPasskey({ credentialId, payloadHash })
      return encodePasskeyAccountSignature(assertion)
    },
  )
  if (signedAuth.length === 0) {
    throw new Error('Transaction did not request authorization from this smart account.')
  }
  if (firstOp.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Expected an invokeContract host function.')
  }

  // Re-simulate with original sequence number so resource fees include __check_auth execution.
  onStatus?.('Metering passkey authorization fee…')
  const inv = firstOp.func.invokeContract
  const freshTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: Address.fromScAddress(inv.contractAddress).toString(),
        function: String(inv.functionName),
        args: inv.args,
        auth: signedAuth,
      }),
    )
    .setTimeout(300)
    .build()
  const resSim = await server.simulateTransaction(freshTx)
  if (!rpc.Api.isSimulationSuccess(resSim)) {
    throw new Error(resSim.error || 'Passkey authorization simulation failed.')
  }
  const finalTx = rpc.assembleTransaction(freshTx, resSim).build()
  const confirmed = await signVerifyAndSend(wallet, server, finalTx, profile, onStatus)
  return { txHash: confirmed.txHash, ledger: confirmed.ledger }
}

export async function submitAddDelegate(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    credentialId: string
    delegatePubkey: string
    role: SmartAccountRole
    maxPerOrder: bigint
    budgetCap: bigint
    expiresAtSec: bigint
    requiredRightsMask: number
    humanApprovalRequiredForPrivate: boolean
  },
  profile: Profile = ARRANGEMENT_V4_PQ,
  onStatus?: (message: string) => void,
): Promise<{ txHash: string; ledger: number }> {
  const pubkeyHex = normalizeDelegatePubkeyHex(params.delegatePubkey)
  const contract = new Contract(params.smartAccountId)
  const op = contract.call(
    'add_delegate',
    xdr.ScVal.scvBytes(Buffer.from(pubkeyHex, 'hex')),
    encodeDelegateGrantScVal({
      active: true,
      role: params.role,
      maxPerOrder: params.maxPerOrder,
      spent: 0n,
      cap: params.budgetCap,
      expiresAtSec: params.expiresAtSec,
      requiredRightsMask: params.requiredRightsMask,
      nonce: 0n,
      humanApprovalRequiredForPrivate: params.humanApprovalRequiredForPrivate,
    }),
  )
  const res = await submitPasskeyAuthorizedCall(
    wallet,
    params.smartAccountId,
    params.credentialId,
    op,
    profile,
    onStatus,
  )
  onStatus?.('Confirming on-chain get_delegate readback…')
  const readback = await readOnChainDelegate(params.smartAccountId, pubkeyHex, profile)
  if (!readback || !readback.active) {
    throw new Error('On-chain get_delegate readback did not confirm the active delegate.')
  }
  return res
}

export async function submitRevokeDelegate(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    credentialId: string
    delegatePubkey: string
  },
  profile: Profile = ARRANGEMENT_V4_PQ,
  onStatus?: (message: string) => void,
): Promise<{ txHash: string; ledger: number }> {
  const pubkeyHex = normalizeDelegatePubkeyHex(params.delegatePubkey)
  const contract = new Contract(params.smartAccountId)
  const op = contract.call('revoke_delegate', xdr.ScVal.scvBytes(Buffer.from(pubkeyHex, 'hex')))
  const res = await submitPasskeyAuthorizedCall(
    wallet,
    params.smartAccountId,
    params.credentialId,
    op,
    profile,
    onStatus,
  )
  onStatus?.('Confirming on-chain delegate revocation…')
  const readback = await readOnChainDelegate(params.smartAccountId, pubkeyHex, profile)
  if (!readback || readback.active) {
    throw new Error('On-chain get_delegate readback still reports delegate active.')
  }
  return res
}

/**
 * Reads the live SAC token balance held directly by a campaign smart account
 * contract (read-only simulation, zero fee).
 */
export async function readOnChainBalance(
  smartAccountId: string,
  assetContractId: string,
  profile: Profile = ARRANGEMENT_V4_PQ,
): Promise<bigint | null> {
  if (!StrKey.isValidContract(smartAccountId) || !StrKey.isValidContract(assetContractId)) {
    return null
  }
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const sac = new Contract(assetContractId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(sac.call('balance', new Address(smartAccountId).toScVal()))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    return null
  }
  try {
    return BigInt(scValToNative(sim.result.retval))
  } catch {
    return null
  }
}

/**
 * Funds a campaign smart account directly from the connected wallet via SAC
 * `transfer(wallet.account -> smartAccountId, amountUnits)`.
 */
export async function submitFundSmartAccount(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    assetContractId: string
    amountUnits: bigint
  },
  profile: Profile = ARRANGEMENT_V4_PQ,
  onStatus?: (message: string) => void,
): Promise<{ txHash: string; ledger: number; balanceAfter: bigint | null }> {
  if (params.amountUnits <= 0n) {
    throw new Error('Funding amount must be positive.')
  }
  if (!StrKey.isValidContract(params.smartAccountId) || !StrKey.isValidContract(params.assetContractId)) {
    throw new Error('Invalid smart account or asset contract ID.')
  }
  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet head…')
  await verifiedNetworkHead(server, profile)
  const account = await server.getAccount(wallet.account)
  const sac = new Contract(params.assetContractId)
  const tx = new TransactionBuilder(account, {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(
      sac.call(
        'transfer',
        new Address(wallet.account).toScVal(),
        new Address(params.smartAccountId).toScVal(),
        nativeToScVal(params.amountUnits, { type: 'i128' }),
      ),
    )
    .setTimeout(300)
    .build()
  onStatus?.('Simulating smart account funding transfer…')
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(sim.error || 'Funding simulation failed.')
  }
  const built = rpc.assembleTransaction(tx, sim).build()
  const confirmed = await signVerifyAndSend(wallet, server, built, profile, onStatus)
  onStatus?.('Confirming smart account balance…')
  const balanceAfter = await readOnChainBalance(params.smartAccountId, params.assetContractId, profile).catch(() => null)
  return { txHash: confirmed.txHash, ledger: confirmed.ledger, balanceAfter }
}

/**
 * Executes a live CAP-0071 delegated SAC `transfer(smartAccount -> payee, amountUnits)`
 * authorized by the non-extractable browser Ed25519 delegate key. The connected
 * wallet only sponsors the Soroban network fee; the music payment moves strictly
 * out of the campaign smart account under its on-chain policy limits.
 */
export async function submitDelegatedTransfer(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    delegatePubkeyHex: string
    assetContractId: string
    payee: string
    amountUnits: bigint
  },
  profile: Profile = ARRANGEMENT_V4_PQ,
  onStatus?: (message: string) => void,
): Promise<{ txHash: string; ledger: number; feeStroops: string }> {
  const pubkeyHex = normalizeDelegatePubkeyHex(params.delegatePubkeyHex)
  if (params.amountUnits <= 0n) {
    throw new Error('Delegated payment amount must be positive.')
  }
  if (!StrKey.isValidContract(params.smartAccountId)) {
    throw new Error('Invalid campaign smart account contract ID.')
  }
  if (!StrKey.isValidContract(params.assetContractId)) {
    throw new Error('Invalid settlement asset contract ID.')
  }

  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet head and delegate grant…')
  const head = await verifiedNetworkHead(server, profile)
  const [grant, currentBalance] = await Promise.all([
    readOnChainDelegate(params.smartAccountId, pubkeyHex, profile),
    readOnChainBalance(params.smartAccountId, params.assetContractId, profile),
  ])
  if (!grant || !grant.active) {
    throw new Error('Delegate key is not active on-chain.')
  }
  if (Number(grant.expiresAt) * 1000 <= Date.now()) {
    throw new Error('Delegate grant has expired on-chain.')
  }
  if (params.amountUnits > grant.maxPerOrder) {
    throw new Error('Amount exceeds delegate on-chain max per order.')
  }
  if (grant.spent + params.amountUnits > grant.cap) {
    throw new Error('Amount exceeds delegate on-chain remaining spend cap.')
  }
  if (currentBalance !== null && currentBalance < params.amountUnits) {
    const have = (Number(currentBalance) / 1e7).toString()
    const need = (Number(params.amountUnits) / 1e7).toString()
    throw new Error(
      `Smart account balance is ${have} (${need} needed). Fund the smart account in Campaigns -> Passkey account first.`,
    )
  }

  const account = await server.getAccount(wallet.account)
  const savedSeq = account.sequenceNumber()
  const expirationLedger = head.sequence + 100

  const sac = new Contract(params.assetContractId)
  const op = sac.call(
    'transfer',
    new Address(params.smartAccountId).toScVal(),
    new Address(params.payee).toScVal(),
    nativeToScVal(params.amountUnits, { type: 'i128' }),
  )

  const baseTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(300)
    .build()

  onStatus?.('Simulating delegated SAC transfer…')
  const sim = await server.simulateTransaction(baseTx)
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const rawErr = sim.error || 'Delegated transfer simulation failed.'
    if (/Error\(Contract,\s*#10\)/.test(rawErr)) {
      throw new Error(
        'Insufficient smart account balance for this transfer (SAC Error #10). Fund the smart account in Campaigns -> Passkey account first.',
      )
    }
    throw new Error(rawErr)
  }
  const assembled = rpc.assembleTransaction(baseTx, sim).build()
  const firstOp = assembled.operations[0]
  if (!firstOp || firstOp.type !== 'invokeHostFunction' || firstOp.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Unexpected delegated transfer operation shape.')
  }

  onStatus?.('Signing payment authorization with browser agent key…')
  const signedAuth = await attachSmartAccountAuth(
    assembled,
    params.smartAccountId,
    profile.networkId,
    expirationLedger,
    async (payloadHash) => {
      const signature = await signWithDelegateKey(pubkeyHex, payloadHash)
      return encodeDelegateAccountSignature({
        delegatePubkeyHex: pubkeyHex,
        signature,
        nonce: grant.nonce,
      })
    },
  )
  if (signedAuth.length === 0) {
    throw new Error('Transaction did not request authorization from this smart account.')
  }

  onStatus?.('Metering delegated authorization fee…')
  const inv = firstOp.func.invokeContract
  const freshTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: Address.fromScAddress(inv.contractAddress).toString(),
        function: String(inv.functionName),
        args: inv.args,
        auth: signedAuth,
      }),
    )
    .setTimeout(300)
    .build()
  const resSim = await server.simulateTransaction(freshTx)
  if (!rpc.Api.isSimulationSuccess(resSim)) {
    throw new Error(resSim.error || 'Delegated authorization simulation failed.')
  }
  const finalTx = rpc.assembleTransaction(freshTx, resSim).build()
  const confirmed = await signVerifyAndSend(wallet, server, finalTx, profile, onStatus)
  return {
    txHash: confirmed.txHash,
    ledger: confirmed.ledger,
    feeStroops: finalTx.fee,
  }
}

export async function isContractAllowed(
  smartAccountId: string,
  targetContractId: string,
  profile: Profile = ARRANGEMENT_V4_SA,
): Promise<boolean> {
  if (!StrKey.isValidContract(smartAccountId) || !StrKey.isValidContract(targetContractId)) {
    return false
  }
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const contract = new Contract(smartAccountId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(contract.call('is_contract_allowed', new Address(targetContractId).toScVal()))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    return false
  }
  try {
    return Boolean(scValToNative(sim.result.retval))
  } catch {
    return false
  }
}

export interface DelegatedCheckoutV4Item {
  slot: number
  musicianHex: string
  payee: string
  sourceHex: string
  minPrice: bigint
  allowedFlags: number
  useCode: number
  validFrom: bigint
  validUntil: bigint
  agreementDigestHex: string
  grantSignatureHex: string
  price: bigint
  grantedFlags: number
  termsHex: string
}

function uintBytes(value: bigint | number, size: number): Buffer {
  return Buffer.from(BigInt(value).toString(16).padStart(size * 2, '0'), 'hex')
}

function decodePayer32(address: string): Buffer {
  if (StrKey.isValidContract(address)) return Buffer.from(StrKey.decodeContract(address))
  if (StrKey.isValidEd25519PublicKey(address)) return Buffer.from(StrKey.decodeEd25519PublicKey(address))
  throw new Error('Invalid payer address.')
}

function v4GrantDigestBytes(
  networkIdHex: string,
  checkoutId: string,
  assetId: string,
  item: DelegatedCheckoutV4Item,
): Buffer {
  return Buffer.from(
    hash(
      Buffer.concat([
        Buffer.from('StemProof/v4/standing_grant\0'),
        exactHex(networkIdHex, 32, 'networkId'),
        Buffer.from(StrKey.decodeContract(checkoutId)),
        Buffer.from(StrKey.decodeContract(assetId)),
        exactHex(item.musicianHex, 32, 'musician'),
        Buffer.from(StrKey.decodeEd25519PublicKey(item.payee)),
        Buffer.from([0]), // payee_mux_id: None
        exactHex(item.sourceHex, 32, 'source'),
        uintBytes(item.minPrice, 8),
        uintBytes(item.allowedFlags, 2),
        uintBytes(item.useCode, 1),
        uintBytes(item.validFrom, 8),
        uintBytes(item.validUntil, 8),
        exactHex(item.agreementDigestHex, 32, 'agreementDigest'),
        Buffer.from([0]), // pq_key_id: None
      ]),
    ),
  )
}

export function agentTermsDigest(campaignId: string, orderId: string, source: string): string {
  const campaign = /^[a-f0-9]{64}$/.test(campaignId)
    ? exactHex(campaignId, 32, 'campaign')
    : hash(Buffer.from(campaignId))
  return Buffer.from(hash(Buffer.concat([
    Buffer.from('StemProof/v4/agent-terms\0'), campaign,
    exactHex(orderId, 32, 'order'), exactHex(source, 32, 'source'),
  ]))).toString('hex')
}

export function computeV4SaOrderDigest(
  networkIdHex: string,
  checkoutId: string,
  assetId: string,
  payer: string,
  orderIdHex: string,
  items: readonly DelegatedCheckoutV4Item[],
): string {
  const itemDigests = items.map((item) => {
    const grant = v4GrantDigestBytes(networkIdHex, checkoutId, assetId, item)
    return Buffer.from(
      hash(
        Buffer.concat([
          Buffer.from('StemProof/v4/item\0'),
          uintBytes(item.slot, 1),
          grant,
          exactHex(item.termsHex, 32, 'terms'),
          uintBytes(item.price, 8),
          uintBytes(item.grantedFlags, 2),
          Buffer.from([0]), // payee_mux_id: None
          Buffer.from([0]), // pq_key_id: None
        ]),
      ),
    )
  })
  return Buffer.from(
    hash(
      Buffer.concat([
        Buffer.from('StemProof/v4/order\0'),
        exactHex(networkIdHex, 32, 'networkId'),
        Buffer.from(StrKey.decodeContract(checkoutId)),
        Buffer.from(StrKey.decodeContract(assetId)),
        uintBytes(0, 4), // settlement_mode = 0 (plaintext)
        decodePayer32(payer),
        exactHex(orderIdHex, 32, 'orderId'),
        ...itemDigests,
      ]),
    ),
  ).toString('hex')
}

export function encodeStandingItemV4ScVal(item: DelegatedCheckoutV4Item): xdr.ScVal {
  // Soroban requires ScMap keys in strict ASCII lexicographical order.
  const entries: Array<[string, xdr.ScVal]> = [
    ['agreement_digest', xdr.ScVal.scvBytes(exactHex(item.agreementDigestHex, 32, 'agreementDigest'))],
    ['allowed_flags', nativeToScVal(item.allowedFlags >>> 0, { type: 'u32' })],
    ['grant_signature', xdr.ScVal.scvBytes(exactHex(item.grantSignatureHex, 64, 'grantSignature'))],
    ['granted_flags', nativeToScVal(item.grantedFlags >>> 0, { type: 'u32' })],
    ['inline_pq_index', xdr.ScVal.scvVoid()],
    ['min_price', nativeToScVal(item.minPrice, { type: 'u64' })],
    ['musician', xdr.ScVal.scvBytes(exactHex(item.musicianHex, 32, 'musician'))],
    ['payee', new Address(item.payee).toScVal()],
    ['payee_mux_id', xdr.ScVal.scvVoid()],
    ['pq_key_id', xdr.ScVal.scvVoid()],
    ['pq_sig', xdr.ScVal.scvVoid()],
    ['price', nativeToScVal(item.price, { type: 'u64' })],
    ['slot', nativeToScVal(item.slot >>> 0, { type: 'u32' })],
    ['source', xdr.ScVal.scvBytes(exactHex(item.sourceHex, 32, 'source'))],
    ['terms', xdr.ScVal.scvBytes(exactHex(item.termsHex, 32, 'terms'))],
    ['use_code', nativeToScVal(item.useCode >>> 0, { type: 'u32' })],
    ['valid_from', nativeToScVal(item.validFrom, { type: 'u64' })],
    ['valid_until', nativeToScVal(item.validUntil, { type: 'u64' })],
    ['wallet_pq_binding_sig', xdr.ScVal.scvVoid()],
  ]
  return xdr.ScVal.scvMap(
    entries.map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  )
}

/**
 * Executes a real CAP-0071 delegated `checkout_v4` invocation on the `v4-sa`
 * checkout contract (`CDEJU4UD...`), authorized by the non-extractable browser
 * Ed25519 delegate key. Produces an on-chain `settled` marker compatible with
 * SCP receipt collection and offline `wasm.review(...)`.
 */
export async function submitDelegatedCheckoutV4(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    delegatePubkeyHex: string
    assetContractId: string
    orderIdHex: string
    items: readonly DelegatedCheckoutV4Item[]
    journal?: PaymentJournal
  },
  profile: Profile = ARRANGEMENT_V4_SA,
  onStatus?: (message: string) => void,
): Promise<{
  txHash: string
  ledger: number
  orderId: string
  orderDigest: string
  feeStroops: string
}> {
  const pubkeyHex = normalizeDelegatePubkeyHex(params.delegatePubkeyHex)
  if (!StrKey.isValidContract(params.smartAccountId) || !StrKey.isValidContract(params.assetContractId)) {
    throw new Error('Invalid smart account or asset contract ID.')
  }
  const orderIdBytes = exactHex(params.orderIdHex, 32, 'orderId')
  const totalAmount = params.items.reduce((sum, it) => sum + it.price, 0n)
  if (totalAmount <= 0n || params.items.length === 0) {
    throw new Error('Checkout requires at least one paid item.')
  }

  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet head, allowlist, and balance…')
  const head = await verifiedNetworkHead(server, profile)
  const [allowed, grant, currentBalance] = await Promise.all([
    isContractAllowed(params.smartAccountId, profile.checkout, profile),
    readOnChainDelegate(params.smartAccountId, pubkeyHex, profile),
    readOnChainBalance(params.smartAccountId, params.assetContractId, profile),
  ])
  if (!allowed) {
    throw new Error(
      `This smart account does not allowlist the current checkout contract (${profile.checkout.slice(0, 8)}…). Deploy a new campaign passkey smart account to enable verified checkout procurement.`,
    )
  }
  if (!grant || !grant.active) {
    throw new Error('Delegate key is not active on-chain.')
  }
  if (Number(grant.expiresAt) * 1000 <= Date.now()) {
    throw new Error('Delegate grant has expired on-chain.')
  }
  if (totalAmount > grant.maxPerOrder) {
    throw new Error('Order amount exceeds delegate on-chain max per order.')
  }
  if (grant.spent + totalAmount > grant.cap) {
    throw new Error('Order amount exceeds delegate on-chain remaining spend cap.')
  }
  if (currentBalance !== null && currentBalance < totalAmount) {
    throw new Error(
      `Smart account balance is ${Number(currentBalance) / 1e7} (${Number(totalAmount) / 1e7} needed). Fund the smart account in Campaigns -> Passkey account first.`,
    )
  }

  const account = await server.getAccount(wallet.account)
  const savedSeq = account.sequenceNumber()
  const expirationLedger = head.sequence + 100

  const checkoutContract = new Contract(profile.checkout)
  const op = checkoutContract.call(
    'checkout_v4',
    new Address(params.smartAccountId).toScVal(),
    xdr.ScVal.scvBytes(orderIdBytes),
    new Address(params.assetContractId).toScVal(),
    nativeToScVal(0, { type: 'u32' }),
    xdr.ScVal.scvVec(params.items.map(encodeStandingItemV4ScVal)),
    xdr.ScVal.scvVec([]),
    xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVoid(),
  )

  const baseTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(300)
    .build()

  onStatus?.('Simulating delegated checkout_v4…')
  const sim = await server.simulateTransaction(baseTx)
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const rawErr = sim.error || 'Delegated checkout_v4 simulation failed.'
    if (/Error\(Contract,\s*#10\)/.test(rawErr)) {
      throw new Error(
        'Insufficient smart account balance for checkout_v4 (SAC Error #10). Fund the smart account in Campaigns -> Passkey account first.',
      )
    }
    throw new Error(rawErr)
  }
  const assembled = rpc.assembleTransaction(baseTx, sim).build()
  const firstOp = assembled.operations[0]
  if (!firstOp || firstOp.type !== 'invokeHostFunction' || firstOp.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Unexpected checkout_v4 operation shape.')
  }

  onStatus?.('Signing checkout_v4 with browser agent key…')
  const signedAuth = await attachSmartAccountAuth(
    assembled,
    params.smartAccountId,
    profile.networkId,
    expirationLedger,
    async (payloadHash) => {
      const signature = await signWithDelegateKey(pubkeyHex, payloadHash)
      return encodeDelegateAccountSignature({
        delegatePubkeyHex: pubkeyHex,
        signature,
        nonce: grant.nonce,
      })
    },
  )
  if (signedAuth.length === 0) {
    throw new Error('Transaction did not request authorization from this smart account.')
  }

  onStatus?.('Metering delegated checkout_v4 fee…')
  const inv = firstOp.func.invokeContract
  const freshTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
    fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: Address.fromScAddress(inv.contractAddress).toString(),
        function: String(inv.functionName),
        args: inv.args,
        auth: signedAuth,
      }),
    )
    .setTimeout(300)
    .build()
  const resSim = await server.simulateTransaction(freshTx)
  if (!rpc.Api.isSimulationSuccess(resSim)) {
    throw new Error(resSim.error || 'Delegated checkout_v4 authorization simulation failed.')
  }
  const finalTx = rpc.assembleTransaction(freshTx, resSim).build()
  const confirmed = await signVerifyAndSend(wallet, server, finalTx, profile, onStatus, params.journal)
  const orderDigest = computeV4SaOrderDigest(
    profile.networkId,
    profile.checkout,
    params.assetContractId,
    params.smartAccountId,
    params.orderIdHex,
    params.items,
  )
  return {
    txHash: confirmed.txHash,
    ledger: confirmed.ledger,
    orderId: params.orderIdHex,
    orderDigest,
    feeStroops: finalTx.fee,
  }
}

/**
 * Verifies on Stellar RPC that `txHash` succeeded and executed either:
 * - the exact challenged `checkout_v4` invocation on `expected.checkout`, or
 * - the exact challenged SAC `transfer(from=smartAccount, to=payee, amount=amountUnits)`.
 */
export async function verifyOnChainDelegatedSettlement(
  txHash: string,
  expected: {
    smartAccount: string
    asset: string
    payee: string
    amountUnits: string
    checkout?: string
    orderDigest?: string
    items?: { source: string; payee: string; price: string }[]
  },
  profile: Profile = ARRANGEMENT_V4_PQ,
): Promise<{ ok: boolean; kind?: 'checkout_v4' | 'transfer'; error?: string }> {
  if (!/^[a-f0-9]{64}$/.test(txHash)) {
    return { ok: false, error: 'Invalid transaction hash.' }
  }
  const server = rpcServer(profile)
  const tx = await server.getTransaction(txHash)
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    return { ok: false, error: `Settlement transaction status is ${tx.status}.` }
  }
  if (expected.orderDigest && (tx.returnValue?.type !== 'scvBytes' ||
      Buffer.from(tx.returnValue.bytes.value).toString('hex') !== expected.orderDigest)) {
    return { ok: false, error: 'Settlement did not return the challenged order digest.' }
  }
  const env = tx.envelopeXdr
  const innerTx =
    env.type === 'envelopeTypeTxFeeBump'
      ? env.value.tx.innerTx.value.tx
      : env.type === 'envelopeTypeTx'
        ? env.value.tx
        : null
  if (!innerTx) {
    return { ok: false, error: 'Unsupported settlement transaction envelope.' }
  }
  const expectedAmount = BigInt(expected.amountUnits)
  for (const op of innerTx.operations) {
    if (op.body.type !== 'invokeHostFunction') continue
    const fn = op.body.value.hostFunction
    if (fn.type !== 'hostFunctionTypeInvokeContract') continue
    const invoke = fn.value
    const contractId = Address.fromScAddress(invoke.contractAddress).toString()
    const fnName = String(invoke.functionName)
    const args = invoke.args

    if (expected.checkout && contractId === expected.checkout && fnName === 'checkout_v4' && args.length >= 5) {
      try {
        const payer = String(scValToNative(args[0]!))
        const asset = String(scValToNative(args[2]!))
        const rawItems = scValToNative(args[4]!) as Array<Record<string, unknown>>
        if (payer === expected.smartAccount && asset === expected.asset && Array.isArray(rawItems)) {
          if (expected.items) {
            const matches = rawItems.length === expected.items.length && rawItems.every((item, i) => {
              const line = expected.items![i]!
              return item.source instanceof Uint8Array && Buffer.from(item.source).toString('hex') === line.source &&
                item.payee === line.payee && String(item.price) === line.price
            })
            if (matches && expected.items.reduce((sum, line) => sum + BigInt(line.price), 0n) === expectedAmount)
              return { ok: true, kind: 'checkout_v4' }
            continue
          }
          const matched = rawItems.length === 1 && rawItems.some((item) => {
            if (!item || typeof item !== 'object') return false
            const payee = String(item.payee ?? '')
            const price = item.price !== undefined ? BigInt(item.price as bigint | number | string) : -1n
            return payee === expected.payee && price === expectedAmount
          })
          if (matched) return { ok: true, kind: 'checkout_v4' }
        }
      } catch {
        continue
      }
    }

    if (!expected.orderDigest && contractId === expected.asset && fnName === 'transfer' && args.length === 3) {
      try {
        const from = String(scValToNative(args[0]!))
        const to = String(scValToNative(args[1]!))
        const amt = BigInt(scValToNative(args[2]!))
        if (from === expected.smartAccount && to === expected.payee && amt === expectedAmount) {
          return { ok: true, kind: 'transfer' }
        }
      } catch {
        continue
      }
    }
  }
  return {
    ok: false,
    error: 'On-chain transaction does not match the challenged checkout_v4 or SAC transfer.',
  }
}
