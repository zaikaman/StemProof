export type KeyRole = 'musician' | 'editor'
export const MAX_FILE_BYTES = 4096
export const PARAMETERS = {
  schema: 'stemproof/key/1',
  kdf: 'PBKDF2-HMAC-SHA256',
  iterations: 600_000,
  cipher: 'AES-256-GCM',
} as const

export type KeyFile = Readonly<typeof PARAMETERS & {
  role: KeyRole
  publicKey: string
  salt: string
  iv: string
  ciphertext: string
}>

export function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

export function unhex(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/.test(value)) throw new Error('Invalid hexadecimal key data.')
  return Uint8Array.from(value.match(/../g)!, pair => parseInt(pair, 16))
}

export function validateKeyFile(file: KeyFile): void {
  const valid = (s: string, n: number) => typeof s === 'string' && s.length === n * 2 && /^[a-f0-9]+$/.test(s)
  if (!file || typeof file !== 'object' || Object.keys(file).length !== 9 ||
      Object.entries(PARAMETERS).some(([key, value]) => file[key as keyof KeyFile] !== value) ||
      (file.role !== 'musician' && file.role !== 'editor') ||
      !valid(file.publicKey, 32) || !valid(file.salt, 16) || !valid(file.iv, 12) ||
      typeof file.ciphertext !== 'string' || !/^(?:[a-f0-9]{2}){64,512}$/.test(file.ciphertext)) {
    throw new Error('Invalid encrypted key or unsupported wrapping parameters.')
  }
}

export function encodeKeyFile(file: KeyFile): string {
  validateKeyFile(file)
  return JSON.stringify(file)
}

export function parseKeyFile(bytes: Uint8Array): KeyFile {
  if (bytes.length > MAX_FILE_BYTES) throw new Error('Encrypted key exceeds 4 KiB.')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // All v1 fields are ASCII scalars. Reject escapes and count keys before JSON
  // parsing so that duplicate properties cannot silently replace an earlier one.
  if (text.includes('\\') || text.split(':').length !== 10) throw new Error('Invalid key fields.')
  const file: KeyFile = JSON.parse(text)
  validateKeyFile(file)
  return Object.freeze(file)
}
