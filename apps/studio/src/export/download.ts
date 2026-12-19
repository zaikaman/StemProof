import { purchaseFileName } from '@stemproof/ui'
import type { Mode } from './eligibility'
export function downloadBytes(txHash: string, digest: string, mode: Mode, bytes: Uint8Array) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid edition fingerprint.')
  const link = document.createElement('a')
  const backup = mode === 'backup'
  link.download = purchaseFileName(txHash, mode, { recut: true, digest })
  link.href = URL.createObjectURL(
    new Blob([bytes.slice()], { type: backup ? 'application/octet-stream' : 'audio/wav' }),
  )
  try {
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
}
