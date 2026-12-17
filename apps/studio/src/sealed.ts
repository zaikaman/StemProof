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
    throw Error('Missing transfer protection.')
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
  return openTransfer(bytes, key)
}

async function openTransfer(bytes: Uint8Array, key: Awaited<ReturnType<typeof decryptKey>>) {
  const result = await decrypt({
    message: await readMessage({ binaryMessage: bytes }),
    decryptionKeys: key,
    format: 'binary',
    config: { maxDecompressedMessageSize: 42 * 1024 * 1024 },
  })
  return result.data
}

export async function checksum(bytes: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}

// A snapshot must be signed by the same private transfer key used to recover it.
// Keep the unlocked key only for the duration of this operation.
export async function vault(backup: string, passphrase: string) {
  const privateKey = await readPrivateKey({ armoredKey: backup })
  if (privateKey.isDecrypted()) throw Error('Choose an encrypted transfer key.')
  const key = await decryptKey({ privateKey, passphrase })
  return {
    publicKey: key.toPublic().armor(),
    open: (bytes: Uint8Array) => openTransfer(bytes, key),
    write: async (bytes: Uint8Array) =>
      encrypt({
        message: await createMessage({ binary: bytes }),
        encryptionKeys: key.toPublic(),
        signingKeys: key,
        format: 'binary',
      }),
    read: async (bytes: Uint8Array) => {
      const result = await decrypt({
        message: await readMessage({ binaryMessage: bytes }),
        decryptionKeys: key,
        verificationKeys: key.toPublic(),
        expectSigned: true,
        format: 'binary',
        config: { maxDecompressedMessageSize: 42 * 1024 * 1024 },
      })
      await result.signatures[0]!.verified
      return result.data
    },
  }
}
