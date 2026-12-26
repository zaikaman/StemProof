import { Buffer } from 'buffer'
import { Keypair, TransactionBuilder, rpc } from '@stellar/stellar-sdk'
import { confidentialGrant, confidentialOpening, reviewConfidential } from '../../../generated/stemproof.js'
import { limits } from '../../protocolLimits.ts'
import { confidentialProfile as profile } from './deployment.ts'
import { checkNetwork, rpcServer } from './network.ts'
import { feePolicyFor } from './feePolicy.ts'
import { encodeCheckoutV4 } from './pqTx.ts'
import type { Purchase } from './types.ts'
import type { PayoutWallet } from './wallet.ts'

const collector = '/v1/receipts/' + profile.epoch + '/'
const encode = (p: Purchase) => new TextEncoder().encode(JSON.stringify(p))
export const receiptSlot = (order: string) => 'stemproof.confidential.' + profile.epoch + '.' + order

export async function payConfidential(
  p: Purchase,
  transfer: Uint8Array,
  key: Uint8Array,
  price: string,
  wallet: PayoutWallet,
  status: (text: string) => void,
) {
  if (wallet.account !== p.payer || !wallet.signContractTx) throw Error('Connect the buyer’s Testnet wallet.')
  if (confidentialOpening(transfer, key)?.toString() !== price)
    throw Error('The opening does not match the signed price.')
  confidentialGrant(encode(p), true)
  const { operation } = encodeCheckoutV4(p, profile, transfer)
  const slot = receiptSlot(p.orderId)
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
  localStorage.setItem(slot, JSON.stringify({ hash, transfer: Buffer.from(transfer).toString('base64') }))
  status('Submitting to Stellar Testnet…')
  const sent = await server.sendTransaction(signed)
  if (sent.status === 'ERROR') {
    localStorage.removeItem(slot)
    throw Error('Stellar rejected the payment.')
  }
  return hash
}

export async function collectConfidential(p: Purchase) {
  const saved = localStorage.getItem(receiptSlot(p.orderId))
  if (!saved) throw Error('No saved transfer on this device.')
  const { hash, transfer } = JSON.parse(saved)
  if (!/^[0-9a-f]{64}$/.test(hash) || typeof transfer !== 'string' || transfer.length > 44000)
    throw Error('Invalid saved transfer.')
  const url = collector + hash
  const register = await fetch(url, { method: 'PUT', cache: 'no-store', redirect: 'error' })
  if (!register.ok)
    throw Error('The collector could not register the transfer. Check the transaction before retrying.')
  const state = await register.json()
  if (state.state !== 'available') return
  const proof = await fetch(url + '/bundle', { cache: 'no-store', redirect: 'error' })
  if (!proof.ok) throw Error('The ledger certificate is unavailable.')
  const fields = [encode(p), Buffer.from(transfer, 'base64'), new Uint8Array(await proof.arrayBuffer())]
  if (fields[2]!.length > limits.proof) throw Error('Oversized certificate.')
  const header = Buffer.alloc(20)
  header.write('CONF')
  header.writeUInt32BE(1, 4)
  fields.forEach((field, i) => header.writeUInt32BE(field.length, 8 + 4 * i))
  const receipt = Buffer.concat([header, ...fields])
  const report = JSON.parse(reviewConfidential(receipt))
  if (report.reason !== 'VIEW_KEY_MISSING' || report.tx !== hash || report.orderId !== p.orderId)
    throw Error('Ledger evidence does not match the signed offer.')
  return new Uint8Array(receipt)
}
