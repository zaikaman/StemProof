// Transport only. Both files still go through the original independent checks, byte for byte.
const magic = 'STEMPROOF-REVIEW-1\n'
const max = 131072
export function reviewKit(policy: Uint8Array, validators: Uint8Array) {
  const prefix = new TextEncoder().encode(magic)
  const data = new Uint8Array(prefix.length + 4 + policy.length + validators.length)
  data.set(prefix)
  new DataView(data.buffer).setUint32(prefix.length, policy.length)
  data.set(policy, prefix.length + 4)
  data.set(validators, prefix.length + 4 + policy.length)
  return data
}
export async function readReviewKit(file: File) {
  const offset = magic.length + 4
  const error = Error(
    'Choose the setup file from your independent reviewer, or use the two separate review files.',
  )
  if (file.size <= offset || file.size > offset + 2 * max) throw error
  const bytes = new Uint8Array(await file.arrayBuffer())
  const length = new DataView(bytes.buffer).getUint32(magic.length)
  const rest = bytes.length - offset - length
  if (
    new TextDecoder().decode(bytes.subarray(0, magic.length)) !== magic ||
    !length ||
    length > max ||
    rest <= 0 ||
    rest > max
  )
    throw error
  return {
    policy: new File([bytes.slice(offset, offset + length)], 'policy.json'),
    validators: new File([bytes.slice(offset + length)], 'validators.toml'),
  }
}
