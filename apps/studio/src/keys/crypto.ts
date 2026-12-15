import { hex, unhex, PARAMETERS, validateKeyFile, type KeyFile, type KeyRole } from './keyfile.ts'

const utf8 = new TextEncoder()
export const PASSPHRASE_HELP = 'Use a unique passphrase of 16–256 characters with at least 8 distinct characters.'

function subtle(): SubtleCrypto {
  if (!globalThis.crypto?.subtle) throw new Error('Local Web Crypto is unavailable. Open on HTTPS or localhost in a supported browser.')
  return globalThis.crypto.subtle
}

async function wrappingKey(passphrase: string, salt: string, usage: 'wrapKey' | 'unwrapKey') {
  const api = subtle()
  const bytes = utf8.encode(passphrase)
  try {
    const password = await api.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey'])
    return await api.deriveKey({
      name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations: PARAMETERS.iterations,
    }, password, { name: 'AES-GCM', length: 256 }, false, [usage])
  } finally {
    bytes.fill(0)
  }
}

function algorithm({ role, publicKey, iv }: Pick<KeyFile, 'role' | 'publicKey' | 'iv'>): AesGcmParams {
  return {
    name: 'AES-GCM', iv: unhex(iv), tagLength: 128,
    additionalData: new Uint8Array([...utf8.encode(PARAMETERS.schema + '/' + role + '/'), ...unhex(publicKey)]),
  }
}

export async function createKeyFile(role: KeyRole, passphrase: string, confirmation: string): Promise<KeyFile> {
  const api = subtle()
  if (passphrase !== confirmation) throw new Error('Passphrases do not match.')
  if (Array.from(passphrase.trim()).length < 16 || Array.from(passphrase).length > 256 ||
      new Set(passphrase.trim()).size < 8 || new TextDecoder().decode(utf8.encode(passphrase)) !== passphrase) {
    throw new Error(PASSPHRASE_HELP)
  }
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
  const iv = hex(crypto.getRandomValues(new Uint8Array(12)))
  const key = await wrappingKey(passphrase, salt, 'wrapKey')
  const pair = await api.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair
  const publicKey = hex(await api.exportKey('raw', pair.publicKey))
  const header = { ...PARAMETERS, role, publicKey, salt, iv }
  // Wrap the key directly so the PKCS#8 plaintext never enters application memory.
  const ciphertext = hex(await api.wrapKey('pkcs8', pair.privateKey, key, algorithm(header)))
  const file = Object.freeze({ ...header, ciphertext })
  validateKeyFile(file)
  return file
}

export async function openSigningKey(file: KeyFile, passphrase: string) {
  validateKeyFile(file)
  const api = subtle()
  const wrapping = await wrappingKey(passphrase, file.salt, 'unwrapKey')
  const privateKey = await api.unwrapKey('pkcs8', unhex(file.ciphertext), wrapping, algorithm(file),
    'Ed25519', false, ['sign'])
  const publicKey = await api.importKey('raw', unhex(file.publicKey), 'Ed25519', false, ['verify'])
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  const signature = await api.sign('Ed25519', privateKey, challenge)
  if (!await api.verify('Ed25519', publicKey, signature, challenge)) throw new Error('Mismatched key pair.')
  return privateKey
}
