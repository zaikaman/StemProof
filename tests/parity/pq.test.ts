import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  initSync,
  review,
  pqKeyFromSeed,
  pqKeyId,
  pqPopMessage,
  pqSign,
  pqVerify,
  pqWalletBindMessage,
} from '@stemproof/generated/stemproof.js'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
import {
  PQ_ALGORITHM,
  PQ_CTX_EDITION,
  PQ_CTX_POP,
  PQ_CTX_PRIVATE_GRANT,
  PQ_CTX_STANDING_GRANT,
  PQ_PUBLIC_KEY_BYTES,
  PQ_SIGNATURE_BYTES,
  hexToBytes,
  packPqKeyRecord,
  unpackPqKeyRecord,
  unwrapPqSeed,
  wrapPqSeed,
} from '../../packages/stellar/src/pqKeys'

const enc = (s: string) => new TextEncoder().encode(s)

describe('CAP-87 hybrid ML-DSA-44 WASM & keystore parity', () => {
  it('requires signatures in the actual offline WAV review when hybrid policy is enabled', () => {
    const policy = JSON.parse(readFileSync('fixtures/trust/policy.json', 'utf8'))
    const result = JSON.parse(review(readFileSync('fixtures/masters/a.wav'), undefined,
      readFileSync('fixtures/briefs/a.json'), enc(JSON.stringify({ ...policy, pqPolicy: 'required_hybrid' })),
      readFileSync('fixtures/trust/validators.toml')))
    expect(result.report.findings).toContainEqual(expect.objectContaining({ reason: 'PQ_KEY_MISSING' }))
  })

  it('generates keys, signs with FIPS 204 contexts, and rejects cross-context or tampered signatures', () => {
    const seed = new Uint8Array(32).fill(7)
    const info = JSON.parse(pqKeyFromSeed(seed)) as {
      algorithm: string
      keyId: string
      publicKey: string
    }
    expect(info.algorithm).toBe(PQ_ALGORITHM)
    expect(info.keyId).toMatch(/^[a-f0-9]{64}$/)
    const pubkey = hexToBytes(info.publicKey)
    expect(pubkey.length).toBe(PQ_PUBLIC_KEY_BYTES)
    expect(Buffer.from(pqKeyId(pubkey)).toString('hex')).toBe(info.keyId)

    const net = new Uint8Array(32).fill(1)
    const contract = new Uint8Array(32).fill(2)
    const owner = new Uint8Array(32).fill(3)
    const kid = hexToBytes(info.keyId)

    const popMsg = pqPopMessage(net, contract, owner, kid)
    const bindMsg = pqWalletBindMessage(net, contract, owner, kid)
    expect(popMsg.length).toBe(32)
    expect(bindMsg.length).toBe(32)

    const popSig = pqSign(seed, popMsg, enc(PQ_CTX_POP))
    expect(popSig.length).toBe(PQ_SIGNATURE_BYTES)
    expect(pqVerify(pubkey, popMsg, popSig, enc(PQ_CTX_POP))).toBe(true)

    // Cross-context rejection
    expect(pqVerify(pubkey, popMsg, popSig, enc(PQ_CTX_STANDING_GRANT))).toBe(false)
    expect(pqVerify(pubkey, popMsg, popSig, enc(PQ_CTX_PRIVATE_GRANT))).toBe(false)
    expect(pqVerify(pubkey, popMsg, popSig, enc(PQ_CTX_EDITION))).toBe(false)

    // Tampered signature rejection
    const tampered = popSig.slice()
    tampered[0] = (tampered[0] ?? 0) ^ 1
    expect(pqVerify(pubkey, popMsg, tampered, enc(PQ_CTX_POP))).toBe(false)
  })

  it('encrypts and restores ML-DSA-44 seeds with AES-256-GCM + PBKDF2 310k iterations', async () => {
    const seed = new Uint8Array(32).fill(42)
    const info = JSON.parse(pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
    const wrapped = await wrapPqSeed(seed, 'correct horse battery staple')
    const record = {
      keyId: info.keyId,
      owner: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      networkId: '1'.repeat(64),
      deploymentEpoch: 'testnet-p30-20261221-v3-2',
      algorithm: PQ_ALGORITHM,
      publicKey: hexToBytes(info.publicKey),
      ...wrapped,
      walletBindingSig: '0'.repeat(128),
      popSig: '0'.repeat(PQ_SIGNATURE_BYTES * 2),
      registeredOnChain: false,
      createdAt: new Date().toISOString(),
    }

    const packed = packPqKeyRecord(record)
    const unpacked = unpackPqKeyRecord(packed)
    const restored = await unwrapPqSeed(unpacked, 'correct horse battery staple')
    expect(Array.from(restored)).toEqual(Array.from(seed))

    await expect(unwrapPqSeed(unpacked, 'wrong passphrase!')).rejects.toThrow(/Wrong passphrase/)
  })
})
