import { reconstruct } from '@stemproof/stellar'
import { strictJson } from '@stemproof/generated/stemproof.js'
import type { OrderRecord } from '../orders/db'
import { getAttempts, markReady } from '../orders/journal'
import { MAX_PROOF } from './client'
import { verifyReceipt } from './verify'

export interface RecoveryProps {
  order: OrderRecord
  policy: Uint8Array
  validators: Uint8Array
}

export async function recoverFile(
  {order,policy,validators}: RecoveryProps, txHash: string, file: Blob, archive: boolean,
) {
  if (!file.size || file.size > MAX_PROOF) throw new Error('Select a JSON file up to 20 MiB.')
  let bundle: Uint8Array = new Uint8Array(await file.arrayBuffer())
  if (archive) {
    const saved = (await getAttempts(order.key)).find(a => a.txHash === txHash)
    if (!saved?.ledger || !saved.resultMetaXdr || !saved.resultXdr) {
      throw new Error('Missing ledger, result or operation metadata. Import the original journal or a complete receipt.')
    }
    const passphrase = JSON.parse(strictJson(policy)).networkPassphrase
    try {
      const text = new TextDecoder('utf-8', {fatal:true}).decode(bundle)
      bundle = new TextEncoder().encode(reconstruct(text, saved, passphrase))
    } catch {
      throw new Error('The archive and saved metadata do not describe the same supported checkout.')
    }
  }
  verifyReceipt(order, txHash, bundle, policy, validators)
  await markReady(order.key, txHash, bundle)
}
