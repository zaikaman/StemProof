import { StrKey, resolveProfile } from '@stemproof/stellar'
import { parts } from '../offers/wire'
import type { OrderRecord } from './db'
import { formatXlm } from './money'
import type { Status } from './state'

const states = ['submitted','confirmed','verified','failed','unresolved'] as const
type Progress = typeof states[number]
export function progress(status:Status): Progress | undefined {
  switch (status) {
    case 'pending': return 'submitted'
    case 'paid':
    case 'ready': return 'confirmed'
    case 'failed': return 'failed'
    case 'reconciling': return 'unresolved'
  }
}

type Update = {
  schema:'stemproof/payment/1'
  part:string
  profile:string
  state:Progress
  ledger:number|null
  txHash:string
  orderId:string
  price:string
  payee:string
}

const hash = /^[a-f0-9]{64}$/
export function readUpdate(data:Uint8Array, part:string|null): Update | {txHash:string} {
  if (data.length > 2048) throw Error('Invalid payment update.')
  const text = new TextDecoder('utf-8',{fatal:true}).decode(data)
  if (hash.test(text)) return {txHash:text}
  const update: Update = JSON.parse(text)
  if (update?.schema !== 'stemproof/payment/1' || update.part !== part || !parts.some(p => p === part) ||
      !states.includes(update.state) || typeof update.txHash !== 'string' || !hash.test(update.txHash) ||
      typeof update.orderId !== 'string' || !hash.test(update.orderId) ||
      typeof update.payee !== 'string' || !StrKey.isValidEd25519PublicKey(update.payee) ||
      typeof update.price !== 'string' || !/^[1-9][0-9]{0,19}$/.test(update.price) ||
      (update.state === 'verified'
        ? !Number.isSafeInteger(update.ledger) || Number(update.ledger) <= 0
        : update.ledger !== null)) throw Error('Check the payment update and assigned part with the producer.')
  resolveProfile(update.profile)
  formatXlm(update.price)
  return update
}

// Only ReceiptPanel supplies a ledger after replay under the current policy.
// An encrypted message remains a producer statement on the receiving device.
export function encodeUpdate(order:OrderRecord, slot:number, ledger:number|null = null) {
  const item = order.purchase.items[slot]
  const part = parts[slot]
  const state = ledger === null ? progress(order.status) : 'verified'
  if (!item || !part || item.slot !== slot || !state || !order.txHash ||
      (ledger !== null && order.status !== 'ready')) throw Error('Recheck the order before sharing.')
  const update:Update = {
    schema:'stemproof/payment/1',part,profile:order.profile,state,ledger,txHash:order.txHash,
    orderId:order.purchase.orderId,price:item.price,payee:item.payee,
  }
  const data = new TextEncoder().encode(JSON.stringify(update))
  readUpdate(data,part)
  return data
}
