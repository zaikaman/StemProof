import { createContext } from 'react'
export type ParcelKind =
  | 'payment'
  | 'preview'
  | 'private'
  | 'backup'
  | 'listening'
  | 'request'
  | 'offer'
  | 'quote'
  | 'consent'
  | 'brief'
  | 'policy'
  | 'validators'
export type ReturnAddress = {
  space: string
  project: string
  sender: string
  part: string | null
  kind: ParcelKind
}
export const addresses = new WeakMap<File, ReturnAddress>()
export type Share = {
  reply?: ReturnAddress | undefined
  kind: ParcelKind
  read: () => Uint8Array
  recipientId?: string
  edition?: string
  parent?: string
  size?: number
  part?: string | undefined
}
export const ShareContext = createContext<((file: Share) => void) | null>(null)
