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
import { ARRANGEMENT_V4_PQ } from './deployment.ts'
import { feePolicyFor } from './feePolicy.ts'
import { rpcServer, verifiedNetworkHead, type Profile } from './network.ts'
import {
  assertCampaignPasskey,
  base64UrlDecode,
  encodeBudgetPolicyScVal,
  encodeDelegateGrantScVal,
  encodePasskeyAccountSignature,
  normalizeDelegatePubkeyHex,
  readOnChainBudget,
  readOnChainDelegate,
  type SmartAccountRole,
} from './smartAccountWallet.ts'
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

async function signVerifyAndSend(
  wallet: PayoutWallet,
  server: rpc.Server,
  tx: ReturnType<TransactionBuilder['build']>,
  profile: Profile,
  onStatus?: (message: string) => void,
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
  const sent = await server.sendTransaction(signed)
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
