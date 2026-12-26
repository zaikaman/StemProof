import 'fake-indexeddb/auto'
import { Buffer } from 'buffer'
import { Keypair } from '@stellar/stellar-sdk'
import { describe, expect, it } from 'vitest'
import {
  deleteDelegateKey,
  generateDelegateKeypair,
  hasDelegateKey,
  signWithDelegateKey,
} from './delegateKeystore.ts'
import { verifyOnChainDelegatedSettlement } from './smartAccountTx.ts'

describe('delegateKeystore (non-extractable WebCrypto Ed25519)', () => {
  it('generates a non-extractable Ed25519 delegate key, signs Soroban payloads, and deletes on revoke', async () => {
    const generated = await generateDelegateKeypair()
    expect(generated.delegatePubkeyHex).toMatch(/^[a-f0-9]{64}$/)
    expect(generated.gAddress).toMatch(/^G[A-Z2-7]{55}$/)

    expect(await hasDelegateKey(generated.delegatePubkeyHex)).toBe(true)
    expect(await hasDelegateKey(generated.gAddress)).toBe(true)
    expect(await hasDelegateKey('00'.repeat(32))).toBe(false)

    const payload = new Uint8Array(32).fill(0x5a)
    const sig = await signWithDelegateKey(generated.delegatePubkeyHex, payload)
    expect(sig.byteLength).toBe(64)
    expect(Keypair.fromPublicKey(generated.gAddress).verify(Buffer.from(payload), Buffer.from(sig))).toBe(true)

    await deleteDelegateKey(generated.gAddress)
    expect(await hasDelegateKey(generated.delegatePubkeyHex)).toBe(false)
    await expect(signWithDelegateKey(generated.delegatePubkeyHex, payload)).rejects.toThrow(/No browser signing key/i)

    // Invalid pubkey formats return false / no-op without throwing
    expect(await hasDelegateKey('not-a-key')).toBe(false)
    await expect(deleteDelegateKey('not-a-key')).resolves.toBeUndefined()
    await expect(signWithDelegateKey('not-a-key', payload)).rejects.toThrow(/No browser signing key/i)
  })

  it('rejects invalid transaction hashes in verifyOnChainDelegatedSettlement', async () => {
    const res = await verifyOnChainDelegatedSettlement('not-a-hash', {
      smartAccount: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
      asset: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
      payee: Keypair.random().publicKey(),
      amountUnits: '10000000',
    })
    expect(res.ok).toBe(false)
  })
})
