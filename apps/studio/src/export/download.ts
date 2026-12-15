import type { Mode } from './eligibility'
import type { Prepared } from './prepare'
import { write } from './validate'

export function download(edition: Prepared, mode: Mode) {
  downloadBytes(edition.digest, mode, write(edition.input, mode))
}

export function downloadBytes(digest: string, mode: Mode, bytes: Uint8Array) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid edition fingerprint.')
  const link = document.createElement('a')
  const backup = mode === 'backup'
  link.download = 'stemproof-' + digest.slice(0, 16) + '-' + mode + (backup ? '.stpf' : '.wav')
  link.href = URL.createObjectURL(
    new Blob([bytes.slice()], { type: backup ? 'application/octet-stream' : 'audio/wav' }),
  )
  try {
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
}
