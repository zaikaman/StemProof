import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Keypair, StrKey } from '@stellar/stellar-sdk'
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
})
