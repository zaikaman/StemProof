import { Buffer } from 'buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Account,
  Address,
  Keypair,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk'
import { ARRANGEMENT_V4_PQ, CATALOG } from './deployment.ts'
import * as networkMod from './network.ts'
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES } from './pqKeys.ts'
import {
  buildRegisterPqKeyOperation,
  buildRegisterPqKeyTx,
  encodeCheckoutV4,
  readOnChainPqKey,
  simulateRegisterPqKeyFee,
  submitRegisterPqKey,
} from './pqTx.ts'
import type { PayoutWallet } from './wallet.ts'

function okSim(retval: xdr.ScVal) {
  const td = new xdr.SorobanTransactionData({
    ext: xdr.SorobanTransactionDataExt.v0(),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 1000,
      diskReadBytes: 100,
      writeBytes: 100,
    }),
    resourceFee: 1000n as never,
  })
  return {
    result: { retval, auth: [] },
    results: [{ xdr: retval.toXdr('base64'), auth: [] }],
    transactionData: td,
    minResourceFee: '1000',
    latestLedger: 6_450_000,
  }
}

describe('pqTx', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('builds and validates register_pq_key operations and transactions', () => {
    const owner = Keypair.random().publicKey()
    const pk = new Uint8Array(PQ_PUBLIC_KEY_BYTES).fill(0x11)
    const pop = new Uint8Array(PQ_SIGNATURE_BYTES).fill(0x22)

    expect(() => buildRegisterPqKeyOperation('bad', pk, pop)).toThrow(/address/)
    expect(() => buildRegisterPqKeyOperation(owner, new Uint8Array(10), pop)).toThrow(/1,312/)
    expect(() => buildRegisterPqKeyOperation(owner, pk, new Uint8Array(10))).toThrow(/2,420/)

    const op = buildRegisterPqKeyOperation(owner, pk, pop)
    expect(op.body.type).toBe('invokeHostFunction')
    if (op.body.type === 'invokeHostFunction' && op.body.value.hostFunction.type === 'hostFunctionTypeInvokeContract') {
      expect(Address.fromScAddress(op.body.value.hostFunction.invokeContract.contractAddress).toString()).toBe(CATALOG.checkout)
    }

    const tx = buildRegisterPqKeyTx(new Account(owner, '1'), owner, pk, pop)
    expect(tx.operations).toHaveLength(1)
  })

  it('reads, simulates, and submits register_pq_key with readback verification', async () => {
    const kp = Keypair.random()
    const owner = kp.publicKey()
    const pk = new Uint8Array(PQ_PUBLIC_KEY_BYTES).fill(0x33)
    const pop = new Uint8Array(PQ_SIGNATURE_BYTES).fill(0x44)
    const keyIdHex = 'ab'.repeat(32)

    expect(await readOnChainPqKey('bad', keyIdHex)).toBeNull()
    expect(await readOnChainPqKey(owner, 'bad')).toBeNull()

    vi.spyOn(networkMod, 'checkNetwork').mockResolvedValue({ sequence: 6_450_000, protocolVersion: 30 } as never)
    vi.spyOn(rpc.Server.prototype, 'getAccount').mockImplementation(async () => new Account(owner, '1'))
    const simSpy = vi.spyOn(rpc.Server.prototype, 'simulateTransaction')

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvBytes(Buffer.from(pk))) as never)
    expect(await readOnChainPqKey(owner, keyIdHex)).toBe(Buffer.from(pk).toString('hex'))

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvVoid()) as never)
    expect(await readOnChainPqKey(owner, keyIdHex)).toBeNull()

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvBytes(Buffer.from([1, 2]))) as never)
    expect(await readOnChainPqKey(owner, keyIdHex)).toBeNull()

    simSpy.mockResolvedValueOnce({ error: 'rpc error' } as never)
    await expect(readOnChainPqKey(owner, keyIdHex)).rejects.toThrow(/PQ key/)

    simSpy.mockResolvedValueOnce({ error: 'sim fail' } as never)
    await expect(simulateRegisterPqKeyFee(owner, pk, pop)).rejects.toThrow(/sim fail/)

    simSpy.mockResolvedValueOnce({ ...okSim(xdr.ScVal.scvVoid()), restorePreamble: { minResourceFee: '10' } } as never)
    await expect(simulateRegisterPqKeyFee(owner, pk, pop)).rejects.toThrow(/restoration/)

    const walletNoSign: PayoutWallet = {
      account: owner,
      walletId: 'session',
      walletName: 'No Contract Sign',
      sign: async (x) => x,
      signMessage: async () => '00'.repeat(64),
      signApproval: async () => '00'.repeat(64),
      funded: async () => true,
      balance: async () => '100000000',
      disconnect: async () => {},
    }
    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvVoid()) as never)
    await expect(submitRegisterPqKey(walletNoSign, pk, pop)).rejects.toThrow(/register_pq_key signing/)

    const wallet: PayoutWallet = {
      ...walletNoSign,
      signContractTx: async (e, passphrase) => {
        const tx = TransactionBuilder.fromXDR(e, passphrase)
        if ('sign' in tx) tx.sign(kp)
        return tx.toXDR()
      },
    }
    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvVoid()) as never)
    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvBytes(Buffer.from(pk))) as never)
    vi.spyOn(rpc.Server.prototype, 'sendTransaction').mockResolvedValueOnce({ status: 'PENDING', hash: keyIdHex } as never)
    vi.spyOn(rpc.Server.prototype, 'getTransaction')
      .mockResolvedValueOnce({ status: 'NOT_FOUND' } as never)
      .mockResolvedValueOnce({
        status: rpc.Api.GetTransactionStatus.SUCCESS,
        ledger: 6_450_010,
        returnValue: xdr.ScVal.scvBytes(Buffer.from(keyIdHex, 'hex')),
      } as never)

    vi.useFakeTimers()
    const promise = submitRegisterPqKey(wallet, pk, pop)
    await vi.advanceTimersByTimeAsync(2500)
    const res = await promise
    vi.useRealTimers()
    expect(res.keyId).toBe(keyIdHex)
    expect(res.ledger).toBe(6_450_010)
    expect(res.contractId).toBe(CATALOG.checkout)
    void nativeToScVal
  })

  it('encodes checkout_v4 invocations and rejects mismatched profile fields', async () => {
    const payee = Keypair.random().publicKey()
    const payer = Keypair.random().publicKey()
    const valid = {
      networkId: CATALOG.networkId,
      checkout: CATALOG.checkout,
      nativeSac: CATALOG.nativeSac,
      payer,
      orderId: 'aa'.repeat(32),
      items: [
        {
          slot: 0,
          musician: '11'.repeat(32),
          payee,
          source: '22'.repeat(32),
          minPrice: '20000000',
          allowedFlags: 127,
          useCode: 1,
          validFrom: '1',
          validUntil: '9999999999',
          agreementDigest: '33'.repeat(32),
          grantSignature: '44'.repeat(64),
          price: '20000000',
          grantedFlags: 127,
          terms: '55'.repeat(32),
          pqKeyId: '66'.repeat(32),
          pqSig: '77'.repeat(2420),
        },
      ],
    }
    const encoded = encodeCheckoutV4({
      ...valid,
      items: [{
        ...valid.items[0]!,
        inlinePqPublicKey: 'aa'.repeat(PQ_PUBLIC_KEY_BYTES),
        walletPqBindingSig: 'bb'.repeat(64),
      }],
    })
    expect(encoded.inlineKeyCount).toBe(1)
    const legacyEncoded = encodeCheckoutV4({
      ...valid,
      networkId: ARRANGEMENT_V4_PQ.networkId,
      checkout: ARRANGEMENT_V4_PQ.checkout,
      nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
      items: [{
        ...valid.items[0]!,
        inlinePqPublicKey: 'aa'.repeat(PQ_PUBLIC_KEY_BYTES),
        walletPqBindingSig: 'bb'.repeat(64),
      }],
    }, ARRANGEMENT_V4_PQ)
    expect(legacyEncoded.inlineKeyCount).toBe(1)
    expect(() => encodeCheckoutV4({ ...valid, networkId: 'ff'.repeat(32) })).toThrow()
    // Unified v4 accepts mode 0 (public, no transfer/proof), mode 1 (transfer only),
    // and mode 2 (transfer + 1,220-byte ZK proof), while rejecting proof without transfer.
    const invokeArgs = (op: typeof encoded.operation) => {
      if (op.body.type !== 'invokeHostFunction' || op.body.value.hostFunction.type !== 'hostFunctionTypeInvokeContract') {
        throw new Error('Expected invokeContract operation')
      }
      return op.body.value.hostFunction.value.args
    }
    expect(invokeArgs(encoded.operation)[3]!.value).toBe(0)
    const transfer = Buffer.from('confidential-transfer')
    const orderId = Buffer.from(await crypto.subtle.digest('SHA-256', transfer)).toString('hex')
    const confPurchase = {
      ...valid,
      orderId,
      asset: CATALOG.assetContract,
      items: [{ ...valid.items[0]!, price: '0', minPrice: '0', allowedFlags: 1027, grantedFlags: 3, terms: orderId }],
    }
    expect(invokeArgs(encodeCheckoutV4(confPurchase, CATALOG, transfer).operation)[3]!.value).toBe(1)
    const plonk = Buffer.concat([Buffer.from('ZKPL'), Buffer.from(CATALOG.zkVkHash, 'hex'), Buffer.alloc(1184)])
    expect(() => encodeCheckoutV4(confPurchase, CATALOG, transfer, new Uint8Array(708))).toThrow(/Invalid confidential/)
    expect(invokeArgs(encodeCheckoutV4(confPurchase, CATALOG, transfer, plonk).operation)[3]!.value).toBe(2)
    expect(() => encodeCheckoutV4(confPurchase, CATALOG, undefined, new Uint8Array(708))).toThrow(/Invalid confidential transfer/)
    expect(() =>
      encodeCheckoutV4({
        ...valid,
        items: [{ ...valid.items[0]!, source: 'bad' }],
      }),
    ).toThrow(/source length/)

    // Indexed inlinePqKeys table, payeeMuxId encoding, and duplicate-key rejection.
    const rawKey = Buffer.alloc(PQ_PUBLIC_KEY_BYTES, 0x55)
    const keyHash = Buffer.from(await crypto.subtle.digest('SHA-256', rawKey)).toString('hex')
    const treasuryContract = Address.fromString(CATALOG.checkout).toString()
    const muxEncoded = encodeCheckoutV4({
      ...valid,
      inlinePqKeys: ['b64:' + rawKey.toString('base64')],
      items: [{
        ...valid.items[0]!,
        payee: treasuryContract,
        payeeMuxId: '70001',
        pqKeyId: keyHash,
        inlinePqIndex: 0,
        walletPqBindingSig: 'bb'.repeat(64),
      }],
    })
    expect(muxEncoded.inlineKeyCount).toBe(1)
    expect(() => encodeCheckoutV4({
      ...valid,
      inlinePqKeys: ['b64:' + rawKey.toString('base64')],
      items: [{
        ...valid.items[0]!,
        pqKeyId: keyHash,
        inlinePqIndex: 1,
        walletPqBindingSig: 'bb'.repeat(64),
      }],
    })).toThrow(/inline key/)
    void StrKey
  })
})
