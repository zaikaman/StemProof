import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createKeyFile, openSigningKey } from './crypto'
import { encodeKeyFile, parseKeyFile, MAX_FILE_BYTES, type KeyFile } from './keyfile'
import { unlock, IDLE_MS } from './session'

const passphrase = crypto.randomUUID()
const bytes = (text: string) => new TextEncoder().encode(text)
const change = (hex: string) => (hex.startsWith('0') ? '1' : '0') + hex.slice(1)

describe('portable signing keys', () => {
  let musician: KeyFile
  let editor: KeyFile
  beforeAll(async () => {
    musician = await createKeyFile('musician', passphrase, passphrase)
    editor = await createKeyFile('editor', passphrase, passphrase)
  })

  it('requires strong matching passphrases', async () => {
    for (const weak of ['', 'short', 'a'.repeat(24)]) {
      await expect(createKeyFile('editor', weak, weak)).rejects.toThrow()
    }
    await expect(createKeyFile('editor', passphrase, passphrase + '!')).rejects.toThrow()
  })

  it('rejects malformed input, extra or duplicate fields and excessive work before decryption', () => {
    const file = encodeKeyFile(musician)
    const malformed = [
      new Uint8Array(MAX_FILE_BYTES + 1), bytes('{'), bytes('{}'),
      bytes(file.replace('{', '{"role":"musician",')),
      ...[{ schema: 'stemproof/key/2' }, { iterations: 1e12 }, { iterations: 1 },
        { iv: musician.iv.slice(2) }, { salt: 'Z'.repeat(32) }, { plaintext: '' },
        { role: 'payer' }, { ciphertext: 'ff' }].map(update => bytes(JSON.stringify({ ...musician, ...update }))),
    ]
    for (const data of malformed) expect(() => parseKeyFile(data)).toThrow()
    expect(file.includes(passphrase)).toBe(false)
    expect(Object.keys(JSON.parse(file)).sort()).toEqual(
      ['cipher', 'ciphertext', 'iterations', 'iv', 'kdf', 'publicKey', 'role', 'salt', 'schema'])
  })

  it('binds the role and public key, rejects a bad tag, wrong passphrase or unrelated file', async () => {
    const wrongTag = change(musician.ciphertext.slice(-2))
    const invalid = [
      { ...musician, ciphertext: musician.ciphertext.slice(0, -2) + wrongTag },
      { ...musician, publicKey: editor.publicKey },
      { ...musician, role: 'editor' as const },
    ]
    for (const file of invalid) await expect(unlock(file, file.role, passphrase)).rejects.toThrow()
    await expect(unlock(musician, 'editor', passphrase)).rejects.toThrow()
    await expect(unlock(musician, musician.role, passphrase + '!')).rejects.toThrow()
    await expect(unlock(editor, editor.role, passphrase, musician.publicKey)).rejects.toThrow()
  })

  it('generates fresh salt, nonce and public key for each wrap, even with the same passphrase', () => {
    for (const field of ['salt', 'iv', 'publicKey'] as const) {
      expect(musician[field] !== editor[field]).toBe(true)
    }
  })

  it('imports the private key as non-exportable and requires local crypto', async () => {
    const key = await openSigningKey(musician, passphrase)
    expect(key.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('pkcs8', key)).rejects.toThrow()
    const original = globalThis.crypto
    try {
      vi.stubGlobal('crypto', undefined)
      await expect(unlock(musician, 'musician', passphrase)).rejects.toThrow(/Web Crypto/)
    } finally {
      vi.stubGlobal('crypto', original)
    }
  })

  it('reopens a download and signs only 32-byte digests until locked', async () => {
    const file = parseKeyFile(bytes(encodeKeyFile(editor)))
    const session = await unlock(file, 'editor', passphrase, editor.publicKey)
    const publicKey = await crypto.subtle.importKey('raw',
      Uint8Array.from(file.publicKey.match(/../g)!, x => parseInt(x, 16)), 'Ed25519', false, ['verify'])
    const message = crypto.getRandomValues(new Uint8Array(32))
    await expect(session.sign(new Uint8Array(31))).rejects.toThrow()
    const signature = await session.sign(message)
    expect(await crypto.subtle.verify('Ed25519', publicKey, new Uint8Array(signature), message)).toBe(true)
    session.lock()
    await expect(session.sign(message)).rejects.toThrow()
  })

  it('discards a pending signature on lock and locks idle sessions', async () => {
    vi.useFakeTimers()
    try {
      const notify = vi.fn()
      const session = await unlock(musician, 'musician', passphrase, undefined, notify)
      const message = new Uint8Array(32)
      const pending = session.sign(message)
      vi.advanceTimersByTime(IDLE_MS)
      expect(notify).toHaveBeenCalledTimes(1)
      await expect(pending).rejects.toThrow()
      await expect(session.sign(message)).rejects.toThrow()
    } finally {
      vi.useRealTimers()
    }
  })
})
