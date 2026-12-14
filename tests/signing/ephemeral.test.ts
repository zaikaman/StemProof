import { expect, test } from 'vitest'

test('disposable signing key cannot be exported and rejects changed bytes', async () => {
  const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']) as CryptoKeyPair
  expect(keys.privateKey.extractable).toBe(false)
  const message = new Uint8Array([1, 2, 3])
  const signature = await crypto.subtle.sign('Ed25519', keys.privateKey, message)
  expect(await crypto.subtle.verify('Ed25519', keys.publicKey, signature, message)).toBe(true)
  message[1] = 0
  expect(await crypto.subtle.verify('Ed25519', keys.publicKey, signature, message)).toBe(false)
})
