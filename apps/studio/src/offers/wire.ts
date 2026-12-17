import { BindingError, strictJson } from '@stemproof/generated/stemproof.js'
import type { Context } from '@stemproof/stellar'
import { LEGACY_TESTNET_IDENTITY, TESTNET_IDENTITY as TESTNET } from '../../../../packages/stellar/src/identity'

export const parts = ['drums', 'bass', 'keys'] as const
export const now = () => Math.floor(Date.now() / 1000)
const limit = 128 * 1024
const encoder = new TextEncoder()

export function encode(value: unknown): string {
  const raw = JSON.stringify(value)
  if (encoder.encode(raw).length > limit) throw new Error('File exceeds 128 KiB.')
  return raw
}
export function bytes(value: unknown) {
  return encoder.encode(encode(value))
}
export function hex(raw: Uint8Array) {
  return Array.from(raw, (x) => x.toString(16).padStart(2, '0')).join('')
}
export function unhex(text: string, size = 32) {
  if (typeof text !== 'string' || text.length !== size * 2 || /[^0-9a-f]/.test(text))
    throw new Error('Invalid hexadecimal value.')
  return Uint8Array.from(text.match(/../g)!, (b) => parseInt(b, 16))
}
export function read(raw: string) {
  if (raw.length > limit) throw new Error('File exceeds 128 KiB.')
  const data = encoder.encode(raw)
  if (data.length > limit) throw new Error('File exceeds 128 KiB.')
  try {
    return JSON.parse(strictJson(data)) as unknown
  } catch (error) {
    if (error instanceof BindingError) error.free()
    throw new Error('Malformed or ambiguous exchange file.')
  }
}
export async function readFile(file: File) {
  if (file.size > limit) throw new Error('File exceeds 128 KiB.')
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
}
export function fields(value: unknown, expected: string[]) {
  if (
    !value ||
    Array.isArray(value) ||
    typeof value !== 'object' ||
    Object.keys(value).length !== expected.length ||
    !expected.every((k) => Object.hasOwn(value, k))
  )
    throw new Error('Unexpected or missing exchange fields.')
}
export function slotIndex(slot: number) {
  if (![0, 1, 2].includes(slot)) throw new Error('Expected drums, bass or keys.')
  return slot
}
export const contextKeys = ['networkId', 'checkout', 'nativeSac', 'payer', 'orderId'] as const
export function contextOf(value: Context): Context {
  const { networkId, checkout, nativeSac, payer, orderId } = value
  if (networkId !== TESTNET.networkId || (checkout !== TESTNET.checkout && checkout !== LEGACY_TESTNET_IDENTITY.checkout) || nativeSac !== TESTNET.nativeSac)
    throw new Error('Unrecognized testnet deployment.')
  unhex(orderId)
  if (typeof payer !== 'string' || !/^G[A-Z2-7]{55}$/.test(payer)) throw new Error('Invalid payer.')
  return { networkId, checkout, nativeSac, payer, orderId }
}
export function savePrivate(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([encode(value)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function reason(error: unknown) {
  if (error instanceof BindingError) {
    const code = error.code
    error.free()
    switch (code) {
      case 'PERMISSION_DENIED':
        return 'The fixed arrangement uses edits this musician did not allow. Review trim, entrance, gain and mute.'
      case 'INVALID_ITEMS':
        return 'Check slot order, positive prices, acceptance deadlines and distinct contributors, recordings and payouts.'
      case 'TRACK_RANGE':
        return 'The fixed arrangement exceeds a recording or the master length.'
      case 'PRICE_OVERFLOW':
        return 'The three prices exceed the supported total.'
      default:
        return 'Invalid exchange data (' + code + '). Check fields, amounts, addresses and arrangement.'
    }
  }
  return error instanceof Error
    ? error.message
    : 'Invalid exchange data. Check fields, amounts, addresses and arrangement.'
}
