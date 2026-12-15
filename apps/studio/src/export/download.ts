import type { Mode } from './eligibility'
import type { Prepared } from './prepare'
import { write } from './validate'

export function download(edition: Prepared, mode: Mode) {
  if (!/^[a-f0-9]{64}$/.test(edition.digest)) throw Error('Invalid edition fingerprint.')
  const bytes = write(edition.input, mode)
  const link = document.createElement('a')
  const backup = mode === 'backup'
  link.download = 'stemproof-' + edition.digest.slice(0, 16) + '-' + mode + (backup ? '.stpf' : '.wav')
  link.href = URL.createObjectURL(
    new Blob([bytes.slice()], { type: backup ? 'application/octet-stream' : 'audio/wav' }),
  )
  try {
    link.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
}
