import { reviewConfidential, reviewCompliance } from '../../privateReview.ts'
import { registerPayment } from './registerPayment.ts'
import { markerById } from './marker.ts'
import { Buffer } from 'buffer'
import { Keypair, TransactionBuilder, rpc } from '@stellar/stellar-sdk'
import { confidentialGrant, confidentialOpening } from '../../../generated/stemproof.js'
import { limits } from '../../protocolLimits.ts'
import {
  ARRANGEMENT_V4,
  HISTORICAL_COMPLIANCE,
  HISTORICAL_CONFIDENTIAL,
  type Profile,
} from './deployment.ts'
import { checkNetwork, rpcServer } from './network.ts'
import { feePolicyFor } from './feePolicy.ts'
import { encodeCheckoutV4 } from './pqTx.ts'
import type { Purchase } from './types.ts'
import type { PayoutWallet } from './wallet.ts'

const profileFor = (p: Purchase) =>
  p.checkout === HISTORICAL_CONFIDENTIAL.checkout
    ? HISTORICAL_CONFIDENTIAL
    : p.checkout === HISTORICAL_COMPLIANCE.checkout
      ? HISTORICAL_COMPLIANCE
      : ARRANGEMENT_V4
const encode = (p: Purchase) => new TextEncoder().encode(JSON.stringify(p))
export const receiptSlot = (order: string, profile: Profile = ARRANGEMENT_V4) => 'stemproof.confidential.' + profile.epoch + '.' + order

export async function payConfidential(
  p: Purchase,
  transfer: Uint8Array,
  key: Uint8Array,
  price: string,
  wallet: PayoutWallet,
  status: (text: string) => void,
  proof?: Uint8Array,
) {
  const profile=profileFor(p)
  const collector='/v1/receipts/'+profile.epoch+'/'
  if (wallet.account !== p.payer || !wallet.signContractTx) throw Error('Connect the buyer’s Testnet wallet.')
  if (confidentialOpening(transfer, key)?.toString() !== price)
    throw Error('The opening does not match the signed price.')
  confidentialGrant(encode(p), true)
  const { operation } = encodeCheckoutV4(p, profile, transfer, proof)
  const slot = receiptSlot(p.orderId,profile)
  if (localStorage.getItem(slot)) throw Error('Check the saved transaction before sending again.')
  status('Checking the Testnet contract and receipt service…')
  const ready = await fetch(collector + 'ready', { cache: 'no-store', redirect: 'error' })
  if (!ready.ok || !(await ready.json()).ready)
    throw Error('The receipt service is unavailable. No payment sent.')
  const server = rpcServer(profile)
  await checkNetwork(server, profile)
  const policy = feePolicyFor(profile.network)
  const tx = new TransactionBuilder(await server.getAccount(p.payer), {
    networkPassphrase: profile.networkPassphrase,
    fee: String(policy.inclusionFeeStroops),
  })
    .addOperation(operation)
    .setTimeout(180)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || ('restorePreamble' in sim && sim.restorePreamble))
    throw Error('Transfer proof rejected. Check the registered accounts, opening and spendable balance.')
  const prepared = rpc.assembleTransaction(tx, sim).build()
  if (BigInt(prepared.fee) > policy.maxCombinedFeeStroops) throw Error('Fee exceeds the Testnet ceiling.')
  const hash = Buffer.from(prepared.hash()).toString('hex')
  await registerPayment(profile.epoch, hash)
  status('Approve the encrypted transfer in your wallet…')
  const signed = TransactionBuilder.fromXDR(
    await wallet.signContractTx(prepared.toXDR(), profile.networkPassphrase),
    profile.networkPassphrase,
  )
  if (
    Buffer.from(signed.hash()).toString('hex') !== hash ||
    signed.signatures.length !== 1 ||
    !Keypair.fromPublicKey(wallet.account).verify(signed.hash(), signed.signatures[0]!.signature)
  )
    throw Error('Wallet returned an invalid transaction.')
  // Preserve the public receipt inputs before the irreversible network send.
  // Never write the opening or negotiation prose into the recovery record.
  if (localStorage.getItem(slot)) throw Error('Check the saved transaction before sending again.')
  const maxTime = Number(prepared.timeBounds?.maxTime)
  if (!Number.isSafeInteger(maxTime) || maxTime <= 0) throw Error('Missing payment expiry. No payment sent.')
  localStorage.setItem(slot, JSON.stringify({
    hash, maxTime, payer: p.payer, transfer: Buffer.from(transfer).toString('base64'),
    zk: proof && Buffer.from(proof).toString('base64'),
  }))
  status('Submitting to Stellar Testnet…')
  const sent = await server.sendTransaction(signed)
  if (!sent || typeof sent.status !== 'string') {
    throw Error(`Unexpected Stellar submission response. Check transaction ${hash} before retrying.`)
  }
  if (typeof sent.hash === 'string' && sent.hash !== hash) {
    throw Error(`Stellar returned a different transaction hash. Check transaction ${hash} before retrying.`)
  }
  switch (sent.status) {
    case 'PENDING':
    case 'DUPLICATE':
      if (sent.hash !== hash) {
        throw Error(`Stellar did not confirm the transaction hash. Check transaction ${hash} before retrying.`)
      }
      return hash
    case 'ERROR': {
      const code = typeof sent.errorResult?.result?.type === 'string' ? sent.errorResult.result.type : undefined
      localStorage.removeItem(slot)
      throw Error(code ? `Stellar rejected the payment (${code}).` : 'Stellar rejected the payment.')
    }
    case 'TRY_AGAIN_LATER':
      throw Error('Stellar is busy (TRY_AGAIN_LATER). Check settlement after the transaction expires in about three minutes.')
    default: {
      const unexpected: string = sent.status
      throw Error(`Stellar did not confirm submission (${unexpected}). Check transaction ${hash} before retrying.`)
    }
  }
}

export async function collectConfidential(p: Purchase, brief?:string) {
  const profile=profileFor(p)
  const collector='/v1/receipts/'+profile.epoch+'/'
  const slot = receiptSlot(p.orderId,profile)
  const saved = localStorage.getItem(slot)
  if (!saved) throw Error('No saved transfer on this device.')
  const { hash, transfer, zk, maxTime, payer } = JSON.parse(saved)
  if (!/^[0-9a-f]{64}$/.test(hash) || typeof transfer !== 'string' || transfer.length > 44000)
    throw Error('Invalid saved transfer.')
  const url = collector + hash
  const register = await fetch(url, { method: 'PUT', cache: 'no-store', redirect: 'error' })
  if (!register.ok && register.status !== 409)
    throw Error('The collector could not register the transfer. Check the transaction before retrying.')
  const state = register.status === 409 ? 'blocked' : (await register.json()).state
  if (state !== 'available') {
    // Local time only avoids an early RPC. Only an empty order at a ledger
    // closed strictly after the signed deadline can release the reservation.
    if (payer === p.payer && Number.isSafeInteger(maxTime) && maxTime > 0 && Date.now() > maxTime * 1000) {
      const marker = await markerById(profile, p.payer, p.orderId, null)
      if (marker.state === 'absent' && marker.closeTime > maxTime && localStorage.getItem(slot) === saved) {
        localStorage.removeItem(slot)
        throw Error('The transaction expired without payment. Review the offer before signing again.')
      }
    }
    if (state === 'blocked') throw Error('Receipt blocked. Keep transaction ' + hash + ' and do not pay again.')
    return
  }
  const proof = await fetch(url + '/bundle', { cache: 'no-store', redirect: 'error' })
  if (!proof.ok) throw Error('The ledger certificate is unavailable.')
  const fields = [encode(p), Buffer.from(transfer, 'base64'), new Uint8Array(await proof.arrayBuffer())]
  if (fields[2]!.length > limits.proof) throw Error('Oversized certificate.')
  const header = Buffer.alloc(20)
  header.write('CONF')
  header.writeUInt32BE(1, 4)
  fields.forEach((field, i) => header.writeUInt32BE(field.length, 8 + 4 * i))
  const receipt = Buffer.concat([header, ...fields])
  if (profile === ARRANGEMENT_V4 ? typeof zk === 'string' : profile === HISTORICAL_COMPLIANCE) {
    if (typeof zk !== 'string' || zk.length !== (profile === ARRANGEMENT_V4 ? 1628 : 944) || !brief) throw Error('Missing saved proof or independent brief.')
    const data = Buffer.concat([Buffer.from(zk, 'base64'), receipt])
    const checked = JSON.parse(reviewCompliance(data, brief))
    if (checked.reason !== 'ZK_PROOF_MATCH' || checked.tx !== hash || checked.orderId !== p.orderId)
      throw Error('The certificate and signed terms do not match.')
    return new Uint8Array(data)
  }
  const report = JSON.parse(reviewConfidential(receipt))
  if (report.reason !== 'VIEW_KEY_MISSING' || report.tx !== hash || report.orderId !== p.orderId)
    throw Error('Ledger evidence does not match the signed offer.')
  return new Uint8Array(receipt)
}
