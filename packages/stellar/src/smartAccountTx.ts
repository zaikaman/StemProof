import { Buffer } from 'buffer'
import {
  Address,
  Contract,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { CATALOG } from './deployment.ts'
import { feePolicyFor } from './feePolicy.ts'
import { rpcServer, verifiedNetworkHead, type Profile } from './network.ts'
import {
  assertSmartAccountWasmHash,
  exactHex,
  signVerifyAndSend,
  submitPasskeyAuthorizedCall,
  type PaymentJournal,
} from './smartAccountAuth.ts'
import {
  executeDelegatedCheckoutV4,
  readOnChainBalance,
  type DelegatedCheckoutV4Item,
} from './delegatedCheckoutV4.ts'
import {
  base64UrlDecode,
  encodeBudgetPolicyScVal,
  encodeDelegateGrantScVal,
  normalizeDelegatePubkeyHex,
  readOnChainBudget,
  readOnChainDelegate,
  type SmartAccountRole,
} from './smartAccountWallet.ts'
import type { PayoutWallet } from './wallet.ts'

export {
  PreBroadcastError,
  attachSmartAccountAuth,
  computeSorobanAuthPayload,
  type PaymentJournal,
} from './smartAccountAuth.ts'
export {
  agentTermsDigest,
  computeV4SaOrderDigest,
  encodeStandingItemV4ScVal,
  isContractAllowed,
  readOnChainBalance,
  verifyOnChainDelegatedSettlement,
  type DelegatedCheckoutV4Item,
} from './delegatedCheckoutV4.ts'

export const SMART_ACCOUNT_WASM_HASH =
  'c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475'

// An account address alone cannot distinguish older deployments that permit
// direct delegate transfers. Keep revocation available for those accounts.
export function requireCurrentAccount(contractId: string, profile: Profile): Promise<void> {
  return assertSmartAccountWasmHash(contractId, profile, SMART_ACCOUNT_WASM_HASH)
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
  },
  profile: Profile = CATALOG,
  onStatus?: (message: string) => void,
): Promise<{ contractId: string; txHash: string; ledger: number }> {
  const server = rpcServer(profile)
  onStatus?.('Checking Stellar Testnet head…')
  await verifiedNetworkHead(server, profile)
  const account = await server.getAccount(wallet.account)
  const wasmHash = exactHex(SMART_ACCOUNT_WASM_HASH, 32, 'wasmHash')
  const salt = Buffer.alloc(32)
  crypto.getRandomValues(salt)

  const { hostname, origin, protocol } = window.location
  if (!hostname || (protocol !== 'https:' && !(protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)))) {
    throw new Error('Deploy a campaign account from a secure passkey origin.')
  }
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
    xdr.ScVal.scvVec([
      xdr.ScVal.scvBytes(hash(Buffer.from(hostname))),
      xdr.ScVal.scvBytes(hash(Buffer.from(origin))),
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
  profile: Profile = CATALOG,
  onStatus?: (message: string) => void,
): Promise<{ txHash: string; ledger: number }> {
  const pubkeyHex = normalizeDelegatePubkeyHex(params.delegatePubkey)
  const contract = new Contract(params.smartAccountId)
  await requireCurrentAccount(params.smartAccountId, profile)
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
  profile: Profile = CATALOG,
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
  profile: Profile = CATALOG,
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
  await requireCurrentAccount(params.smartAccountId, profile)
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
 * Executes a real CAP-0071 delegated `checkout_v4` invocation on the `v4-sa`
 * checkout contract (`CC3EIJ4V...`), authorized by the non-extractable browser
 * Ed25519 delegate key. Produces an on-chain `settled` marker compatible with
 * SCP receipt collection and offline `wasm.review(...)`.
 */
export function submitDelegatedCheckoutV4(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    delegatePubkeyHex: string
    assetContractId: string
    orderIdHex: string
    items: readonly DelegatedCheckoutV4Item[]
    journal?: PaymentJournal
  },
  profile: Profile = CATALOG,
  onStatus?: (message: string) => void,
) {
  return executeDelegatedCheckoutV4(wallet, params, SMART_ACCOUNT_WASM_HASH, profile, onStatus)
}
