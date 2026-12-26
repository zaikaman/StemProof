import { orderAsset, USDC_ISSUER } from './assets.ts'
import { Asset, Account, Keypair, Transaction, rpc, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { build } from './build.ts'
import { CheckoutError, simulationError } from './errors.ts'
import {
  assertFeeBounds,
  assertGrossDebitWithinPolicy,
  computeSpendable,
  feePolicyFor,
  type FeePolicy,
} from './feePolicy.ts'
import { inspect, type Candidate } from './inspect.ts'
import { assertActive, contractKeys, readArchivedEntries, verifiedDeployment, verifiedHead, rpcServer, type DeploymentState, type Profile } from './network.ts'
import type { Purchase } from './types.ts'

export function spendable(
  balance: bigint,
  reserve: bigint,
  subentries: number,
  sponsoring: number,
  sponsored: number,
  selling: bigint,
  policy: FeePolicy = feePolicyFor('testnet'),
) {
  return computeSpendable(balance, reserve, subentries, sponsoring, sponsored, selling, policy)
}

export interface PreflightOptions {
  assetAvailable?: bigint
  policy?: FeePolicy
  resourceFee?: bigint
}

export function preflight(
  p: Purchase,
  fresh: boolean[],
  available: bigint,
  reserve: bigint,
  fee: bigint,
  options: PreflightOptions = {},
) {
  const asset = orderAsset(p)
  if (fresh.length !== p.items.length) throw new CheckoutError('SimulationFailed')
  if (!asset.allowsFreshGCreation && fresh.some((absent, i) => absent && p.items[i]!.payee.startsWith('G'))) {
    throw Error('USDC cannot create a payout account. Fund the recipient and add a USDC trustline first.')
  }
  const policy = options.policy ?? feePolicyFor('testnet')
  if (reserve < policy.minBaseReserveStroops || fee <= 0n || fee > policy.maxCombinedFeeStroops) {
    throw new CheckoutError('SimulationFailed')
  }
  if (options.resourceFee !== undefined) {
    assertFeeBounds(policy, fee, options.resourceFee, new CheckoutError('SimulationFailed'))
  }
  if (
    p.items.some(
      (i, n) =>
        i.payee !== p.payer &&
        fresh[n] &&
        BigInt(i.price) < policy.freshAccountReserveMultiplier * reserve,
    )
  ) {
    throw new CheckoutError('TransferFailed')
  }
  const itemTotal = p.items.reduce((total, i) => total + BigInt(i.price), 0n)
  if (asset.symbol === 'USDC' && (options.assetAvailable === undefined || options.assetAvailable < itemTotal)) {
    throw Error('Check the USDC trustline and available USDC balance.')
  }
  assertGrossDebitWithinPolicy(policy, asset.symbol === 'XLM' ? itemTotal : 0n, fee, available)
}

function accountKey(address:string) {
  return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({accountId:Keypair.fromPublicKey(address).xdrPublicKey()}))
}

async function balances(server:rpc.Server,p:Purchase,profile:Profile) {
  const payerKey = accountKey(p.payer)
  const asset = orderAsset(p)
  const destinations = p.items.map(i => i.payee.startsWith('G') ? accountKey(i.payee) : null)
  const lines = asset.symbol === 'USDC' ? [p.payer, ...p.items.map(i => i.payee)].filter(a => a.startsWith('G')).map(address =>
    xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
      asset: new Asset('USDC', USDC_ISSUER).toTrustLineXDRObject(),
    }))) : []
  const uniqueKeys = new Map<string, xdr.LedgerKey>()
  for (const key of [payerKey, ...destinations, ...lines]) {
    if (!key) continue
    const encoded = key.toXDR('base64')
    if (!uniqueKeys.has(encoded)) uniqueKeys.set(encoded, key)
  }
  const [deployment, rows] = await Promise.all([
    verifiedDeployment(server, profile),
    server.getLedgerEntries(...uniqueKeys.values()),
  ])
  const head = deployment.head
  const ledger = head.sequence
  const header = head.headerXdr
  if (header.ledgerSeq !== head.sequence || header.ledgerVersion !== profile.protocol ||
      !Number.isSafeInteger(rows.latestLedger) || Math.abs(head.sequence-rows.latestLedger)>5)
    throw new CheckoutError('UntrustedNetwork')
  const get = (key:xdr.LedgerKey)=>rows.entries.find(e=>e.key.toXDR('base64')===key.toXDR('base64'))?.val
  const row = get(payerKey)
  if (row?.type !== 'account') throw new CheckoutError('InsufficientFunds')
  const entry = row.value
  const ext = entry.ext.type === 'v1' ? entry.ext.value : undefined
  const sponsor = ext?.ext.type === 'v2' ? ext.ext.value : undefined
  const policy = feePolicyFor(profile.network)
  const reserve = BigInt(header.baseReserve)
  const available = spendable(entry.balance,reserve,entry.numSubEntries,
    sponsor?.numSponsoring??0,sponsor?.numSponsored??0,ext?.liabilities.selling??0n,policy)
  const fresh = destinations.map(key => !!key && !get(key))
  if (lines.length && fresh.includes(true)) throw Error('USDC cannot create an unfunded recipient account.')
  let assetAvailable = 0n
  for (const [i, key] of lines.entries()) {
    const line = get(key)
    if (line?.type !== 'trustline' || !(line.value.flags & 1)) throw Error('An authorized USDC trustline is required for each account.')
    if (!i) assetAvailable = line.value.balance - (line.value.ext.type === 'v1' ? line.value.ext.value.liabilities.selling : 0n)
  }
  return {ledger,deployment,account:new Account(p.payer,entry.seqNum.toString()),available,reserve,fresh,assetAvailable}
}

function assertArchivalMatches(deployment: DeploymentState, profile: Profile, data: xdr.SorobanTransactionData, error: CheckoutError) {
  let archived: Set<string>
  try {
    archived = new Set(readArchivedEntries(data, profile.protocol).keys)
  } catch {
    throw error
  }
  const { instanceKey, codeKey } = contractKeys(profile)
  if (archived.has(instanceKey.toXDR('base64')) !== (deployment.instance === 'archived') ||
      archived.has(codeKey.toXDR('base64')) !== (deployment.code === 'archived')) {
    throw error
  }
}

// Re-read the deployment, sequence, restoration state and spendable funds after a wallet or collector wait.
export async function checkFunding(p:Purchase, candidate:Candidate, profile:Profile) {
  assertActive(profile,p)
  const server = rpcServer(profile)
  if (candidate.profile !== profile.epoch) throw new CheckoutError('ChangedTransaction')
  inspect(p,candidate.envelopeXdr,profile,false,candidate)
  const {ledger,deployment,account,available,reserve,fresh,assetAvailable} = await balances(server,p,profile)
  if (BigInt(account.sequenceNumber()) + 1n !== BigInt(candidate.sequence) ||
      fresh.some((value,i) => value !== candidate.fresh[i])) throw new CheckoutError('ChangedTransaction')
  const envelope = xdr.TransactionEnvelope.fromXDR(candidate.envelopeXdr,'base64')
  if (envelope.type !== 'envelopeTypeTx' || envelope.value.tx.ext.type !== 'sorobanData')
    throw new CheckoutError('ChangedTransaction')
  assertArchivalMatches(deployment,profile,envelope.value.tx.ext.value,new CheckoutError('ChangedTransaction'))
  preflight(p,fresh,available,reserve,BigInt(candidate.feeStroops),{
    assetAvailable, policy: feePolicyFor(profile.network),
    resourceFee: envelope.value.tx.ext.value.resourceFee,
  })
  return {ledger,availableStroops:available.toString()}
}

export async function simulate(p:Purchase,digest:string,profile:Profile):Promise<Candidate> {
  assertActive(profile,p)
  const server = rpcServer(profile)
  const {ledger,deployment,account,available,reserve,fresh,assetAvailable} = await balances(server,p,profile)
  const now = Math.floor(Date.now()/1000)
  if (p.items.some((i)=>Number(i.validFrom)>now)) throw new CheckoutError('NotYetValid')
  const txNow = Math.max(now-15,...p.items.map((i)=>Number(i.validFrom)))
  const tx = build(p,account,profile,txNow)
  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim)) throw simulationError(sim.error)
  if ('restorePreamble' in sim && sim.restorePreamble !== undefined)
    throw new CheckoutError('RestoreRequired')
  if (!sim.result || !Number.isSafeInteger(sim.latestLedger) || sim.latestLedger<ledger ||
      sim.result.retval.type !== 'scvBytes' ||
      Buffer.from(sim.result.retval.value.value).toString('hex') !== digest)
    throw new CheckoutError('SimulationFailed')
  const op = tx.operations[0]
  // Some nodes omit auth for an already authorized invocation. Reject any suggested replacement.
  if (op?.type !== 'invokeHostFunction' || (sim.result.auth.length &&
      (sim.result.auth.length !== 1 || sim.result.auth[0]?.toXDR('base64') !== op.auth?.[0]?.toXDR('base64'))))
    throw new CheckoutError('Unauthorized')
  const data = sim.transactionData.build()
  if (data.resources.instructions<=0 || data.resources.writeBytes<=0 || data.resourceFee<=0n ||
      data.resourceFee!==BigInt(sim.minResourceFee)) throw new CheckoutError('SimulationFailed')
  assertArchivalMatches(deployment,profile,data,new CheckoutError('SimulationFailed'))
  const policy = feePolicyFor(profile.network)
  const built = rpc.assembleTransaction(tx,sim).build()
  const builtEnvelope = built.toEnvelope()
  if (BigInt(built.fee)!==policy.inclusionFeeStroops+data.resourceFee || builtEnvelope.type!=='envelopeTypeTx' ||
      builtEnvelope.value.tx.ext.type!=='sorobanData' ||
      builtEnvelope.value.tx.ext.value.toXDR('base64')!==data.toXDR('base64'))
    throw new CheckoutError('SimulationFailed')
  assertFeeBounds(policy,BigInt(built.fee),data.resourceFee,new CheckoutError('SimulationFailed'))
  preflight(p,fresh,available,reserve,BigInt(built.fee),{policy,assetAvailable,resourceFee:data.resourceFee})
  const candidate = inspect(p,built.toXDR(),profile,false)
  if (Number(candidate.maxTime)<=Date.now()/1000) throw new CheckoutError('Expired')
  return {...candidate,digest,profile:profile.epoch,fresh,availableStroops:available.toString()}
}

/** The journal calls this exactly once after committing send_started. No retry on RPC errors. */
export async function broadcast(profile:Profile,envelopeXdr:string,purchase:Purchase,candidate:Candidate):Promise<{ txHash: string; status: 'PENDING' }> {
  assertActive(profile,purchase)
  inspect(purchase,envelopeXdr,profile,true,candidate)
  const server = rpcServer(profile)
  await verifiedHead(server,profile)
  const tx = new Transaction(envelopeXdr,profile.networkPassphrase)
  const expectedHash = Buffer.from(tx.hash()).toString('hex')
  const now = Math.floor(Date.now()/1000)
  if (!tx.timeBounds || Number(tx.timeBounds.minTime)>now || Number(tx.timeBounds.maxTime)<=now ||
      Number(tx.timeBounds.maxTime)>now+900) throw new CheckoutError('Expired')
  let response: rpc.Api.SendTransactionResponse
  try {
    response = await server.sendTransaction(tx)
  } catch {
    throw new CheckoutError('UnknownOutcome', { rpcStatus: 'TRANSPORT_ERROR' })
  }
  if (!response || typeof response.hash !== 'string' || typeof response.status !== 'string') {
    throw new CheckoutError('UnknownOutcome', { rpcStatus: 'INVALID_RESPONSE' })
  }
  if (response.hash !== expectedHash) {
    throw new CheckoutError('UnknownOutcome', { rpcStatus: 'WRONG_HASH', returnedHash: response.hash })
  }
  switch (response.status) {
    case 'PENDING':
      return { txHash: expectedHash, status: 'PENDING' }
    case 'DUPLICATE':
      throw new CheckoutError('UnknownOutcome', { rpcStatus: 'DUPLICATE' })
    case 'TRY_AGAIN_LATER':
      throw new CheckoutError('UnknownOutcome', { rpcStatus: 'TRY_AGAIN_LATER' })
    case 'ERROR':
      throw new CheckoutError('UnknownOutcome', { rpcStatus: 'ERROR' })
    default:
      throw new CheckoutError('UnknownOutcome', { rpcStatus: 'INVALID_RESPONSE' })
  }
}
