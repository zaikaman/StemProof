import { limits } from '../../../../packages/protocolLimits.ts'
import { BindingError } from '@stemproof/generated/stemproof.js'

export const parts = ['drums', 'bass', 'keys'] as const
export const now = () => Math.floor(Date.now() / 1000)
const limit = limits.record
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
