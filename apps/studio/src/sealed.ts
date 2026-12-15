import {
  generateKey,
  readKey,
  readPrivateKey,
  decryptKey,
  encrypt,
  decrypt,
  createMessage,
  readMessage,
} from 'openpgp'

export async function generate(passphrase: string) {
  if (passphrase.length < 16)
    throw Error('Use at least 16 characters. Store the backup and passphrase separately.')
  return generateKey({
    type: 'ecc',
    curve: 'curve25519Legacy',
    userIDs: [{ name: 'StemProof file transfer' }],
    passphrase,
    format: 'armored',
  })
}
export async function identify(armor: string) {
  const key = await readKey({ armoredKey: armor })
  if (key.isPrivate()) throw Error('Only public encryption keys can be registered.')
  return key.getFingerprint()
}
export async function seal(bytes: Uint8Array, armor: string, fingerprint: string) {
  if ((await identify(armor)) !== fingerprint.trim().toLowerCase())
    throw Error('Fingerprint mismatch. Check with the recipient independently.')
  return encrypt({
    message: await createMessage({ binary: bytes }),
    encryptionKeys: await readKey({ armoredKey: armor }),
    format: 'binary',
  })
}
export async function unseal(bytes: Uint8Array, backup: string, passphrase: string) {
  const privateKey = await readPrivateKey({ armoredKey: backup })
  if (privateKey.isDecrypted()) throw Error('Select an encrypted transfer key.')
  const key = await decryptKey({ privateKey, passphrase })
  const result = await decrypt({
    message: await readMessage({ binaryMessage: bytes }),
    decryptionKeys: key,
    format: 'binary',
    config: { maxDecompressedMessageSize: 42 * 1024 * 1024 },
  })
  return result.data
}
