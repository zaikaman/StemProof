let pending: File | undefined
export function openVerifier(file: File) {
  pending = file
  location.hash = 'verify'
  setTimeout(() => {
    if (pending === file) pending = undefined
  }, 30000)
}
export function takeVerifierFile() {
  const file = pending
  pending = undefined
  return file
}
