export type VerifierFiles = {
  origin: 'review' | 'studio'
  wav: File
  backup?: File
  brief?: File
  policy?: File
  validators?: File
}

let pending: VerifierFiles | undefined
export function openVerifier(input: File | VerifierFiles) {
  const files = input instanceof File ? { wav: input, origin: 'studio' as const } : input
  pending = files
  location.hash = 'verify'
  setTimeout(() => {
    if (pending === files) pending = undefined
  }, 30000)
}
export function takeVerifierFiles() {
  const files = pending
  pending = undefined
  return files
}
