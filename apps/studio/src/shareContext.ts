import { createContext } from 'react'
export type ParcelKind =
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
export type Share = { kind: ParcelKind; read: () => Uint8Array; recipientId?: string }
export const ShareContext = createContext<((file: Share) => void) | null>(null)
