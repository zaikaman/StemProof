import { Account, Keypair } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { describe, expect, it } from 'vitest'
import { ARRANGEMENT_V4_PQ } from './deployment.ts'
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES } from './pqKeys.ts'
import { buildRegisterPqKeyOperation, buildRegisterPqKeyTx, encodeCheckoutV4 } from './pqTx.ts'

describe('pqTx Soroban v4-pq client builders', () => {
  const owner = Keypair.random().publicKey()
  const pk = new Uint8Array(PQ_PUBLIC_KEY_BYTES).fill(7)
  const pop = new Uint8Array(PQ_SIGNATURE_BYTES).fill(9)

  it('builds a valid register_pq_key invocation targeting v4-pq contract', () => {
    const op = buildRegisterPqKeyOperation(owner, pk, pop)
    expect(op.body.type).toBe('invokeHostFunction')
    const tx = buildRegisterPqKeyTx(new Account(owner, '1'), owner, pk, pop, ARRANGEMENT_V4_PQ)
    expect(tx.operations.length).toBe(1)
    expect(tx.networkPassphrase).toBe(ARRANGEMENT_V4_PQ.networkPassphrase)
  })

  it('rejects invalid owner address, pubkey length, and PoP length', () => {
    expect(() => buildRegisterPqKeyOperation('BAD', pk, pop)).toThrow(/Invalid owner/)
    expect(() => buildRegisterPqKeyOperation(owner, new Uint8Array(10), pop)).toThrow(/1,312/)
    expect(() => buildRegisterPqKeyOperation(owner, pk, new Uint8Array(10))).toThrow(/2,420/)
  })

  it('deduplicates repeated inline ML-DSA-44 public keys in checkout_v4', () => {
    const musicianKp = Keypair.random()
    const musicianHex = Buffer.from(musicianKp.rawPublicKey()).toString('hex')
    const payee = musicianKp.publicKey()
    const pkHex = Buffer.from(pk).toString('hex')
    const sigHex = Buffer.from(pop).toString('hex')
    const baseItem = {
      musician: musicianHex,
      payee,
      minPrice: '10000000',
      price: '10000000',
      allowedFlags: 127,
      grantedFlags: 127,
      useCode: 1,
      validFrom: '1',
      validUntil: '9999999999',
      agreementDigest: 'aa'.repeat(32),
      grantSignature: 'bb'.repeat(64),
      terms: 'cc'.repeat(32),
      pqKeyId: 'dd'.repeat(32),
      inlinePqPublicKey: pkHex,
      pqSig: sigHex,
      walletPqBindingSig: 'ee'.repeat(64),
    }

    const { operation, inlineKeyCount } = encodeCheckoutV4({
      networkId: ARRANGEMENT_V4_PQ.networkId,
      checkout: ARRANGEMENT_V4_PQ.checkout,
      nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
      payer: owner,
      orderId: '11'.repeat(32),
      items: [
        { ...baseItem, slot: 0, source: '01'.repeat(32) },
        { ...baseItem, slot: 1, source: '02'.repeat(32) },
      ],
    })
    expect(inlineKeyCount).toBe(1)
    expect(operation.body.type).toBe('invokeHostFunction')
  })
})
