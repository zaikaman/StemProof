import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Keypair, StrKey } from '@stemproof/stellar'
import { initSync, pqKeyFromSeed, pqPopMessage, pqSign, pqVerify, pqWalletBindMessage } from '@stemproof/generated/stemproof.js'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
import { ARRANGEMENT_V4_PQ } from '../../../../packages/stellar/src/deployment'
import {
  PQ_CTX_EDITION,
  PQ_CTX_POP,
  PQ_CTX_PRIVATE_GRANT,
  PQ_CTX_STANDING_GRANT,
  bytesToHex,
  formatWalletPqBindText,
  hexToBytes,
  packPqKeyRecord,
  unpackPqKeyRecord,
  unwrapPqSeed,
  wrapPqSeed,
} from '../../../../packages/stellar/src/pqKeys'
import { db } from '../orders/db'
import { createPqKeyBackupFile, importPqKeyBackupFile } from '../workspace/recoveryExport'
import { expectedBindMessage, listPqKeys, pqBindDigestHex, sha256Bytes, signWithActivePqKey } from './pqSigning'

const enc = (s: string) => new TextEncoder().encode(s)

describe('Studio PQ key helpers & binding parity', () => {
  it('computes identical SEP-53 wallet PQ binding message in TS and WASM', async () => {
    const owner = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
    const seed = new Uint8Array(32).fill(19)
    const info = JSON.parse(pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
    const digestHex = await pqBindDigestHex(owner, info.keyId)
    const text = formatWalletPqBindText(digestHex)
    const tsPrefixed = enc('Stellar Signed Message:\n' + text)
    const tsHash = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', tsPrefixed)))
    const wasmHash = bytesToHex(
      pqWalletBindMessage(
        hexToBytes(ARRANGEMENT_V4_PQ.networkId),
        StrKey.decodeContract(ARRANGEMENT_V4_PQ.checkout),
        StrKey.decodeEd25519PublicKey(owner),
        hexToBytes(info.keyId),
      ),
    )
    expect(tsHash).toBe(wasmHash)
  })

  it('restores an encrypted key only for its wallet and signs with the restored key', async () => {
    const wallet = Keypair.random()
    const owner = wallet.publicKey()
    const seed1 = new Uint8Array(32).fill(31)
    const seed2 = new Uint8Array(32).fill(32)
    const info1 = JSON.parse(pqKeyFromSeed(seed1)) as { keyId: string; publicKey: string }
    const info2 = JSON.parse(pqKeyFromSeed(seed2)) as { keyId: string; publicKey: string }
    expect(info1.keyId).not.toBe(info2.keyId)

    const pk1 = hexToBytes(info1.publicKey)
    const popMsg = pqPopMessage(
      hexToBytes(ARRANGEMENT_V4_PQ.networkId),
      StrKey.decodeContract(ARRANGEMENT_V4_PQ.checkout),
      StrKey.decodeEd25519PublicKey(owner),
      hexToBytes(info1.keyId),
    )
    const popSig = pqSign(seed1, popMsg, enc(PQ_CTX_POP))
    expect(pqVerify(pk1, popMsg, popSig, enc(PQ_CTX_POP))).toBe(true)

    const wrapped = await wrapPqSeed(seed1, 'studio-pq-passphrase')
    const rec = {
      keyId: info1.keyId,
      owner,
      networkId: ARRANGEMENT_V4_PQ.networkId,
      deploymentEpoch: ARRANGEMENT_V4_PQ.epoch,
      algorithm: 'ML-DSA-44' as const,
      publicKey: pk1,
      ...wrapped,
      walletBindingSig: bytesToHex(wallet.sign(Buffer.from(expectedBindMessage(owner, info1.keyId)))),
      popSig: bytesToHex(popSig),
      registeredOnChain: false,
      createdAt: new Date().toISOString(),
    }
    const roundtrip = unpackPqKeyRecord(packPqKeyRecord(rec))
    const unwrapped = await unwrapPqSeed(roundtrip, 'studio-pq-passphrase')
    expect(bytesToHex(unwrapped)).toBe(bytesToHex(seed1))
    await expect(unwrapPqSeed(roundtrip, 'wrong-passphrase')).rejects.toThrow(/Wrong passphrase/)

    const digest = await sha256Bytes([enc('StemProof/v4/self_test\0'), hexToBytes(info1.keyId)])
    await db.pqKeys.put(roundtrip)
    const { blob, name, count } = await createPqKeyBackupFile(owner, 'backup-passphrase')
    expect(count).toBe(1)
    const file = new File([blob], name)
    await db.pqKeys.delete(info1.keyId)
    const sign = () => signWithActivePqKey(owner, digest, PQ_CTX_STANDING_GRANT, 'studio-pq-passphrase')
    await expect(sign()).rejects.toThrow(/No local ML-DSA-44 key/)
    await expect(importPqKeyBackupFile(file, 'backup-passphrase', Keypair.random().publicKey())).rejects.toThrow(/different wallet/)
    await expect(importPqKeyBackupFile(file, 'wrong-passphrase', owner)).rejects.toThrow()
    expect(await listPqKeys(owner)).toHaveLength(0)
    expect(await importPqKeyBackupFile(file, 'backup-passphrase', owner)).toEqual({ imported: 1 })
    const restored = await sign()
    expect(restored.pqKeyId).toBe(info1.keyId)
    expect(pqVerify(pk1, digest, hexToBytes(restored.pqSigHex), enc(PQ_CTX_STANDING_GRANT))).toBe(true)
    const sig = pqSign(unwrapped, digest, enc(PQ_CTX_STANDING_GRANT))
    expect(pqVerify(pk1, digest, sig, enc(PQ_CTX_STANDING_GRANT))).toBe(true)
    expect(pqVerify(pk1, digest, sig, enc(PQ_CTX_EDITION))).toBe(false)
    expect(pqVerify(pk1, digest, sig, enc(PQ_CTX_PRIVATE_GRANT))).toBe(false)
  })
})
