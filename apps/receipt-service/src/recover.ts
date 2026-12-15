import { reconstruct } from '@stemproof/stellar/reconstruct'
import { CollectionError } from './backoff.ts'
import type { Capture } from './capture.ts'

/** No trust grant here. The client must independently verify every bundle. */
export function recover(bundle: string, saved: Capture, passphrase: string,
  mode: 'transaction' | 'invocation' = 'transaction') {
  try {
    return reconstruct(bundle, saved, passphrase, mode)
  } catch {
    throw new CollectionError('contradiction')
  }
}
