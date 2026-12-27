import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Keypair, StrKey, TransactionBuilder } from '@stellar/stellar-sdk'
import { confidentialProfile } from './deployment.ts'
import type { Purchase } from './types.ts'

const wasmMocks = vi.hoisted(() => ({
  confidentialOpening: vi.fn(() => 1000n),
  confidentialGrant: vi.fn(() => undefined),
  reviewConfidential: vi.fn(() => JSON.stringify({ reason: 'VIEW_KEY_MISSING', tx: 'ab'.repeat(32), orderId: 'order-1' })),
  reviewCompliance: vi.fn(() => JSON.stringify({ reason: 'ZK_PROOF_MATCH', tx: 'ab'.repeat(32), orderId: 'order-1' })),
}))

const fakeTx = vi.hoisted(() => ({
  fee: '100',
  timeBounds: { maxTime: '1700000180' },
  hash: () => Uint8Array.from({ length: 32 }, () => 0xab),
  toXDR: () => 'unsigned-xdr',
}))

vi.mock('@stellar/stellar-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stellar/stellar-sdk')>()
  return {
    ...actual,
    TransactionBuilder: Object.assign(
      class MockTransactionBuilder {
        addOperation() { return this }
        setTimeout() { return this }
        build() { return fakeTx }
      },
      { fromXDR: actual.TransactionBuilder.fromXDR },
    ),
    rpc: {
      ...actual.rpc,
      Api: { ...actual.rpc.Api, isSimulationSuccess: () => true },
      assembleTransaction: () => ({ build: () => fakeTx }),
    },
  }
})
vi.mock('../../../generated/stemproof.js', () => wasmMocks)
vi.mock('./marker.ts', () => ({ markerById: vi.fn() }))
import { markerById } from './marker.ts'
vi.mock('./pqTx.ts', () => ({
  encodeCheckoutV4: vi.fn(() => ({
    operation: { type: 'invokeHostFunction' },
  })),
}))
vi.mock('./network.ts', () => ({
  checkNetwork: vi.fn(async () => undefined),
  rpcServer: vi.fn(),
}))

import { rpcServer } from './network.ts'
import { collectConfidential, payConfidential, receiptSlot } from './confidential.ts'

describe('confidential payment pre-send registration and blocked collection', () => {
  const storage = new Map<string, string>()

  beforeEach(() => {
    storage.clear()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v) },
      removeItem: (k: string) => { storage.delete(k) },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('registers the exact transaction hash before requesting wallet signature and aborts when registration fails', async () => {
    const buyer = Keypair.random()
    const purchase = {
      networkId: confidentialProfile.networkId,
      checkout: confidentialProfile.checkout,
      nativeSac: confidentialProfile.nativeSac,
      payer: buyer.publicKey(),
      orderId: 'order-1',
      items: [],
    } as unknown as Purchase
    vi.mocked(rpcServer).mockReturnValue({
      getAccount: async () => ({ accountId: () => buyer.publicKey(), sequenceNumber: () => '1', incrementSequenceNumber: () => {} }),
      simulateTransaction: async () => ({}),
      sendTransaction: async () => ({ status: 'PENDING' }),
    } as never)

    const order: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/ready')) {
        order.push('ready')
        return new Response(JSON.stringify({ ready: true }), { status: 200 })
      }
      if (init?.method === 'PUT') {
        order.push('register')
        return new Response(JSON.stringify({ profile: confidentialProfile.epoch, txHash: 'ab'.repeat(32), state: 'failed' }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }))

    const signContractTx = vi.fn(async () => {
      order.push('sign')
      return 'signed-xdr'
    })
    const wallet = { account: buyer.publicKey(), signContractTx } as never
    await expect(
      payConfidential(purchase, new Uint8Array([1]), new Uint8Array([2]), '1000', wallet, vi.fn()),
    ).rejects.toThrow(/registration was not confirmed/i)
    expect(order).toEqual(['ready', 'register'])
    expect(signContractTx).not.toHaveBeenCalled()
    expect(StrKey.isValidEd25519PublicKey(buyer.publicKey())).toBe(true)
  })

  it('stops cleanly with transaction hash when collector returns 409 or blocked state', async () => {
    const hash = 'ab'.repeat(32)
    const purchase = {
      networkId: confidentialProfile.networkId,
      checkout: confidentialProfile.checkout,
      nativeSac: confidentialProfile.nativeSac,
      payer: Keypair.random().publicKey(),
      orderId: 'order-2',
      items: [],
    } as unknown as Purchase
    storage.set(receiptSlot('order-2', confidentialProfile), JSON.stringify({ hash, transfer: 'AA==' }))

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ state: 'blocked' }), { status: 409 })))
    await expect(collectConfidential(purchase)).rejects.toThrow(`Receipt blocked. Keep transaction ${hash} and do not pay again.`)

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ state: 'blocked' }), { status: 200 })))
    await expect(collectConfidential(purchase)).rejects.toThrow(`Receipt blocked. Keep transaction ${hash} and do not pay again.`)
  })

  it('handles sendTransaction statuses and retains or clears the recovery slot safely', async () => {
    const buyer = Keypair.random()
    const txHash = 'ab'.repeat(32)
    const txHashBytes = Uint8Array.from({ length: 32 }, () => 0xab)
    const sig = buyer.sign(txHashBytes)
    const slot = receiptSlot('order-3', confidentialProfile)
    const purchase = {
      networkId: confidentialProfile.networkId,
      checkout: confidentialProfile.checkout,
      nativeSac: confidentialProfile.nativeSac,
      payer: buyer.publicKey(),
      orderId: 'order-3',
      items: [],
    } as unknown as Purchase
    const wallet = { account: buyer.publicKey(), signContractTx: vi.fn(async () => 'signed-xdr') } as never

    const runWith = async (sendResponse: unknown) => {
      storage.clear()
      vi.spyOn(TransactionBuilder, 'fromXDR').mockReturnValueOnce({
        hash: () => txHashBytes,
        signatures: [{ signature: sig }],
      } as never)
      vi.mocked(rpcServer).mockReturnValue({
        getAccount: async () => ({ accountId: () => buyer.publicKey(), sequenceNumber: () => '1', incrementSequenceNumber: () => {} }),
        simulateTransaction: async () => ({}),
        sendTransaction: async () => sendResponse,
      } as never)
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith('/ready')) return Response.json({ ready: true })
        if (init?.method === 'PUT') {
          return Response.json({ profile: confidentialProfile.epoch, txHash, state: 'pending_rpc' })
        }
        return new Response('{}', { status: 404 })
      }))
      return payConfidential(purchase, new Uint8Array([1]), new Uint8Array([2]), '1000', wallet, vi.fn())
    }

    expect(await runWith({ status: 'PENDING', hash: txHash })).toBe(txHash)
    expect(storage.get(slot)).toBeTruthy()

    expect(await runWith({ status: 'DUPLICATE', hash: txHash })).toBe(txHash)
    expect(storage.get(slot)).toBeTruthy()

    await expect(runWith({ status: 'TRY_AGAIN_LATER', hash: txHash })).rejects.toThrow(`TRY_AGAIN_LATER`)
    expect(storage.get(slot)).toBeTruthy()
    expect(JSON.parse(storage.get(slot)!)).toMatchObject({ maxTime: 1700000180, payer: purchase.payer })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'pending_rpc' })))
    for (const marker of [
      { state: 'absent', closeTime: 1700000180 }, { state: 'unknown' }, { state: 'conflict' },
      { state: 'matching', ledger: 42 },
    ] as const) {
      vi.mocked(markerById).mockResolvedValueOnce(marker)
      await collectConfidential(purchase)
      expect(storage.has(slot)).toBe(true)
    }
    vi.mocked(markerById).mockResolvedValueOnce({ state: 'absent', closeTime: 1700000181 })
    await expect(collectConfidential(purchase)).rejects.toThrow('expired without payment')
    expect(markerById).toHaveBeenCalledWith(confidentialProfile, purchase.payer, purchase.orderId, null)
    expect(storage.has(slot)).toBe(false)

    await expect(runWith({ status: 'QUEUED', hash: txHash })).rejects.toThrow(`QUEUED`)
    expect(storage.get(slot)).toBeTruthy()

    await expect(runWith({ status: 'PENDING' })).rejects.toThrow(`did not confirm the transaction hash`)
    expect(storage.get(slot)).toBeTruthy()

    await expect(runWith({ status: 'PENDING', hash: 'cd'.repeat(32) })).rejects.toThrow(`different transaction hash`)
    expect(storage.get(slot)).toBeTruthy()

    await expect(runWith({})).rejects.toThrow(`Unexpected Stellar submission response`)
    expect(storage.get(slot)).toBeTruthy()

    await expect(runWith({ status: 'ERROR', hash: 'cd'.repeat(32) })).rejects.toThrow(`different transaction hash`)
    expect(storage.get(slot)).toBeTruthy()

    await expect(runWith({ status: 'ERROR', hash: txHash, errorResult: { result: { type: 'txBadSeq' } } })).rejects.toThrow(
      'Stellar rejected the payment (txBadSeq).',
    )
    expect(storage.get(slot)).toBeUndefined()

    await expect(runWith({ status: 'ERROR', hash: txHash })).rejects.toThrow('Stellar rejected the payment.')
    expect(storage.get(slot)).toBeUndefined()
  })
})
