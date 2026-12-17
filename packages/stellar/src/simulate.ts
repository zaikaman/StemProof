import { Account, Address, Keypair, Transaction, rpc, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { build } from './build.ts'
import { CheckoutError, simulationError } from './errors.ts'
import { inspect, type Candidate } from './inspect.ts'
import { assertProfile, checkLedger, rpcServer, type Profile } from './network.ts'
import type { Purchase } from './types.ts'

export function spendable(balance:bigint, reserve:bigint, subentries:number,
    sponsoring:number, sponsored:number, selling:bigint) {
  return balance - reserve * BigInt(2 + subentries + sponsoring - sponsored) - selling
}

export function preflight(p:Purchase, fresh:boolean[], available:bigint, reserve:bigint, fee:bigint) {
  if (reserve<=0n || fee<=0n || fee>10_000_000n) throw new CheckoutError('SimulationFailed')
  if (p.items.some((i,n)=>i.payee!==p.payer && fresh[n] && BigInt(i.price)<2n*reserve)) throw new CheckoutError('TransferFailed')
  if (p.items.reduce((total,i)=>total+BigInt(i.price),fee)>available) throw new CheckoutError('InsufficientFunds')
}

function accountKey(address:string) {
  return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({accountId:Keypair.fromPublicKey(address).xdrPublicKey()}))
}

async function balances(server:rpc.Server,p:Purchase,profile:Profile) {
  const instanceKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract:new Address(p.checkout).toScAddress(),key:xdr.ScVal.scvLedgerKeyContractInstance(),
    durability:xdr.ContractDataDurability.persistent,
  }))
  const payerKey = accountKey(p.payer)
  const destinations = p.items.map(i=>accountKey(i.payee))
  const uniqueKeys = new Map<string, xdr.LedgerKey>()
  for (const key of [instanceKey, payerKey, ...destinations]) {
    const encoded = key.toXDR('base64')
    if (!uniqueKeys.has(encoded)) uniqueKeys.set(encoded, key)
  }
  const [network, head, rows] = await Promise.all([
    server.getNetwork(),
    server.getLatestLedger(),
    server.getLedgerEntries(...uniqueKeys.values()),
  ])
  if (network.passphrase !== profile.networkPassphrase || String(network.protocolVersion) !== String(profile.protocol))
    throw new CheckoutError('UntrustedNetwork')
  checkLedger(profile,head)
  const ledger = head.sequence
  const header = head.headerXdr
  if (header.ledgerSeq !== head.sequence || header.ledgerVersion !== profile.protocol ||
      !Number.isSafeInteger(rows.latestLedger) || Math.abs(head.sequence-rows.latestLedger)>5)
    throw new CheckoutError('UntrustedNetwork')
  const get = (key:xdr.LedgerKey)=>rows.entries.find(e=>e.key.toXDR('base64')===key.toXDR('base64'))?.val
  const instance = get(instanceKey)
  if (instance?.type !== 'contractData' || instance.value.val.type !== 'scvContractInstance')
    throw new CheckoutError('UntrustedNetwork')
  const executable = instance.value.val.value.executable
  if (executable.type !== 'contractExecutableWasm' ||
      Buffer.from(executable.value.value).toString('hex') !== profile.deploymentWasmHash)
    throw new CheckoutError('UntrustedNetwork')
  const row = get(payerKey)
  if (row?.type !== 'account') throw new CheckoutError('InsufficientFunds')
  const entry = row.value
  const ext = entry.ext.type === 'v1' ? entry.ext.value : undefined
  const sponsor = ext?.ext.type === 'v2' ? ext.ext.value : undefined
  const reserve = BigInt(header.baseReserve)
  const available = spendable(entry.balance,reserve,entry.numSubEntries,
    sponsor?.numSponsoring??0,sponsor?.numSponsored??0,ext?.liabilities.selling??0n)
  return {ledger,account:new Account(p.payer,entry.seqNum.toString()),available,reserve,
    fresh:destinations.map(key=>!get(key))}
}

// Re-read the deployment, sequence and spendable funds after a wallet or collector wait.
export async function checkFunding(p:Purchase, candidate:Candidate, profile:Profile) {
  assertProfile(profile,p)
  const server = rpcServer(profile)
  const {ledger,account,available,reserve,fresh} = await balances(server,p,profile)
  if (BigInt(account.sequenceNumber()) + 1n !== BigInt(candidate.sequence) ||
      fresh.some((value,i) => value !== candidate.fresh[i])) throw new CheckoutError('ChangedTransaction')
  preflight(p,fresh,available,reserve,BigInt(candidate.feeStroops))
  return {ledger,availableStroops:available.toString()}
}

export async function simulate(p:Purchase,digest:string,profile:Profile):Promise<Candidate> {
  assertProfile(profile,p)
  const server = rpcServer(profile)
  const {ledger,account,available,reserve,fresh} = await balances(server,p,profile)
  const now = Math.floor(Date.now()/1000)
  if (p.items.some((i)=>Number(i.validFrom)>now)) throw new CheckoutError('NotYetValid')
  const txNow = Math.max(now-15,...p.items.map((i)=>Number(i.validFrom)))
  const tx = build(p,account,profile,txNow)
  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim)) throw simulationError(sim.error)
  if (rpc.Api.isSimulationRestore(sim)) throw new CheckoutError('RestoreRequired')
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
  const built = rpc.assembleTransaction(tx,sim).build()
  if (BigInt(built.fee)!==100n+data.resourceFee) throw new CheckoutError('SimulationFailed')
  preflight(p,fresh,available,reserve,BigInt(built.fee))
  const candidate = inspect(p,built.toXDR(),profile,false)
  if (Number(candidate.maxTime)<=Date.now()/1000) throw new CheckoutError('Expired')
  return {...candidate,digest,profile:profile.epoch,fresh,availableStroops:available.toString()}
}

/** The journal calls this exactly once after committing send_started. No retry on RPC errors. */
export async function broadcast(profile:Profile,envelopeXdr:string):Promise<void> {
  const server = rpcServer(profile)
  const tx = new Transaction(envelopeXdr,profile.networkPassphrase)
  const now = Math.floor(Date.now()/1000)
  if (!tx.timeBounds || Number(tx.timeBounds.minTime)>now || Number(tx.timeBounds.maxTime)<=now ||
      Number(tx.timeBounds.maxTime)>now+900) throw new CheckoutError('Expired')
  try {
    const response = await server.sendTransaction(tx)
    if (response.hash!==Buffer.from(tx.hash()).toString('hex') || response.status!=='PENDING')
      throw new CheckoutError('UnknownOutcome')
  } catch {
    throw new CheckoutError('UnknownOutcome')
  }
}
