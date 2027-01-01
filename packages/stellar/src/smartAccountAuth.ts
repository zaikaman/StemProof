import { Buffer } from 'buffer'
import {
  Account,
  Address,
  Keypair,
  Operation,
  TransactionBuilder,
  hash,
  rpc,
  xdr,
} from '@stellar/stellar-sdk'
import { feePolicyFor } from './feePolicy.ts'
import { rpcServer, verifiedNetworkHead, type Profile } from './network.ts'
import {
  assertCampaignPasskey,
  encodePasskeyAccountSignature,
} from './smartAccountWallet.ts'
import type { PayoutWallet } from './wallet.ts'

export class PreBroadcastError extends Error {
  readonly preBroadcast = true
  constructor(message: string) {
    super(message)
    this.name = 'PreBroadcastError'
  }
}

export function exactHex(value: string, expectedBytes: number, label: string): Buffer {
  const clean = value.trim().toLowerCase()
  if (!/^[a-f0-9]+$/.test(clean) || clean.length !== expectedBytes * 2) {
    throw new Error(`Invalid ${label} hex length.`)
  }
  return Buffer.from(clean, 'hex')
}

export async function assertSmartAccountWasmHash(
  contractId: string,
  profile: Profile,
  expectedWasmHash: string,
): Promise<void> {
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(contractId).toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
  }))
  const { entries } = await rpcServer(profile).getLedgerEntries(key)
  const row = entries[0]
  if (entries.length === 1 && row?.key.toXDR('base64') === key.toXDR('base64') &&
      row.val.type === 'contractData' && row.val.value.val.type === 'scvContractInstance') {
    const executable = row.val.value.val.value.executable
    if (executable.type === 'contractExecutableWasm' &&
        Buffer.from(executable.value.value).toString('hex') === expectedWasmHash) return
  }
  throw new Error('Unrecognized smart account code. Revoke old delegates and deploy a new campaign account.')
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

export type PaymentJournal = {
  register: (hash: string) => Promise<void>
  beforeSend: (hash: string) => Promise<void>
  rejected: (hash: string) => Promise<unknown>
}

export async function signVerifyAndSend(
  wallet: PayoutWallet,
  server: rpc.Server,
  tx: ReturnType<TransactionBuilder['build']>,
  profile: Profile,
  onStatus?: (message: string) => void,
  journal?: PaymentJournal,
): Promise<{ txHash: string; ledger: number; returnValue?: xdr.ScVal }> {
  if (!wallet.signContractTx) {
    throw new PreBroadcastError(
      'This wallet adapter does not expose Soroban contract signing yet. Use the Testnet session wallet or Freighter / Varial.',
    )
  }
  const expectedHash = Buffer.from(tx.hash()).toString('hex')
  const policy = feePolicyFor(profile.network)
  if (BigInt(tx.fee) > policy.maxCombinedFeeStroops) {
    throw new PreBroadcastError(`Estimated fee ${tx.fee} exceeds ceiling ${policy.maxCombinedFeeStroops}.`)
  }
  let signedXdr: string
  try {
    await journal?.register(expectedHash)
    onStatus?.('Approve the Testnet transaction in your wallet…')
    signedXdr = await wallet.signContractTx(tx.toXDR(), profile.networkPassphrase)
  } catch (err) {
    if (err instanceof PreBroadcastError) throw err
    throw new PreBroadcastError(err instanceof Error ? err.message : String(err))
  }
  const signed = TransactionBuilder.fromXDR(signedXdr, profile.networkPassphrase)
  if (!('signatures' in signed) || signed.signatures.length === 0) {
    throw new PreBroadcastError('Wallet returned an unsigned transaction.')
  }
  if (Buffer.from(signed.hash()).toString('hex') !== expectedHash) {
    throw new PreBroadcastError('Wallet modified the transaction before signing.')
  }
  const sig = signed.signatures[0]
  if (!sig || !Keypair.fromPublicKey(wallet.account).verify(signed.hash(), sig.signature)) {
    throw new PreBroadcastError('Invalid wallet signature.')
  }
  onStatus?.('Submitting to Stellar Testnet…')
  try {
    await journal?.beforeSend(expectedHash)
  } catch (err) {
    if (err instanceof PreBroadcastError) throw err
    throw new PreBroadcastError(err instanceof Error ? err.message : String(err))
  }
  const sent = await server.sendTransaction(signed)
  if (sent.status === 'ERROR') {
    await journal?.rejected(expectedHash)
    throw new PreBroadcastError(`Transaction rejected (${sent.status}).`)
  }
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
      throw new PreBroadcastError(`Transaction failed on-chain (${res.status}).`)
    }
    return {
      txHash: expectedHash,
      ledger: res.ledger,
      ...(res.returnValue ? { returnValue: res.returnValue } : {}),
    }
  }
  throw new Error(`Transaction ${expectedHash} is still pending confirmation.`)
}

export async function submitPasskeyAuthorizedCall(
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
