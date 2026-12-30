// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  ARRANGEMENT_V4,
  Account,
  CheckoutError,
  Keypair,
  StrKey,
  Transaction,
  build,
  type Profile,
  type Purchase,
} from '@stemproof/stellar'
import { initSync, licenseOrderDigest, licenseTermsDigest } from '@stemproof/generated/stemproof.js'
import { executeLiveTestnetCheck, LiveCheckError, type LiveCheckStage } from './liveCheck'

const FIXED_NOW = 1798610000
const originalFetch = globalThis.fetch

function mockOrderDigests() {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  return {
    termsDigest: (raw: Uint8Array) => licenseTermsDigest(raw),
    orderDigest: (raw: Uint8Array) => licenseOrderDigest(raw),
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('executeLiveTestnetCheck', () => {
  test('executes one ephemeral atomic checkout and returns verified payout receipt', async () => {
    const burner = Keypair.random()
    const stages: LiveCheckStage[] = []
    let counter = 1
    let capturedPurchase: Purchase | undefined
    let capturedDigest = ''
    let signedEnvelope = ''

    const result = await executeLiveTestnetCheck(
      { onProgress: (stage) => stages.push(stage) },
      {
        isOnline: () => true,
        nowSec: () => FIXED_NOW,
        randomBytes: (len) => new Uint8Array(len).fill(counter++),
        createKeypair: () => burner,
        loadDigests: async () => mockOrderDigests(),
        fundAccount: async (account) => {
          expect(account).toBe(burner.publicKey())
        },
        readBalance: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce('100000000000'),
        simulateCheckout: async (purchase, digest, profile) => {
          expect(profile).toBe(ARRANGEMENT_V4)
          expect(purchase.payer).toBe(burner.publicKey())
          expect(purchase.items).toHaveLength(3)
          capturedPurchase = purchase
          capturedDigest = digest
          const account = new Account(purchase.payer, '100')
          const rawTx = build(purchase, account, profile, FIXED_NOW - 5)
          // Avoid SorobanData XDR requirement in unit test by returning a minimal fake candidate.
          return {
            txHash: Buffer.from(rawTx.hash()).toString('hex'),
            envelopeXdr: rawTx.toXDR(),
            feeStroops: '72383',
            sequence: '101',
            minTime: String(FIXED_NOW - 5),
            maxTime: String(FIXED_NOW + 895),
            archivedSorobanEntries: [],
            fresh: [false, false, false],
            digest,
            profile: profile.epoch,
            availableStroops: '99990000000',
          }
        },
        broadcastCheckout: async (profile, envelopeXdr, purchase, candidate) => {
          expect(profile).toBe(ARRANGEMENT_V4)
          expect(purchase).toBe(capturedPurchase)
          signedEnvelope = envelopeXdr
          const tx = new Transaction(envelopeXdr, profile.networkPassphrase)
          expect(tx.signatures).toHaveLength(1)
          expect(burner.verify(tx.hash(), tx.signatures[0]!.signature)).toBe(true)
          return { txHash: candidate.txHash, status: 'PENDING' }
        },
        verifyHead: async () => 6500000,
        getTransaction: vi
          .fn()
          .mockResolvedValueOnce({
            status: 'NOT_FOUND',
            txHash: '',
            latestLedger: 6500001,
            latestLedgerCloseTime: 1798610000,
            oldestLedger: 6499000,
            oldestLedgerCloseTime: 1798600000,
          })
          .mockImplementationOnce(async (txHash: string) => ({
            status: 'SUCCESS',
            txHash,
            envelopeXdr: signedEnvelope,
            resultXdr: 'res',
            resultMetaXdr: 'meta',
            ledger: 6500002,
            latestLedger: 6500002,
            latestLedgerCloseTime: 1798610005,
            oldestLedger: 6499000,
            oldestLedgerCloseTime: 1798600000,
            feeBump: false,
          })),
        verifyApplied: (order, row, digest) => {
          expect(order.profile).toBe(ARRANGEMENT_V4.epoch)
          expect(digest).toBe(capturedDigest)
          return {
            txHash: row.txHash,
            sequence: '101',
            minTime: String(FIXED_NOW - 5),
            maxTime: String(FIXED_NOW + 895),
            stage: 'confirmed' as const,
            envelopeXdr: row.envelopeXdr ?? '',
            ledger: row.ledger ?? null,
            resultXdr: row.resultXdr ?? null,
            resultMetaXdr: row.resultMetaXdr ?? null,
            feeStroops: '72383',
          }
        },
        summarizePayment: (order) => ({
          feeStroops: '72383',
          transfers: order.purchase.items.map((item) => ({
            slot: item.slot,
            payee: item.payee,
            price: item.price,
            created: false,
            before: '0',
            after: item.price,
          })),
        }),
        sleep: async () => {},
      },
    )

    expect(stages).toEqual([
      'creating-key',
      'funding',
      'simulating',
      'signing',
      'broadcasting',
      'confirming',
    ])
    expect(result.payer).toBe(burner.publicKey())
    expect(StrKey.isValidEd25519PublicKey(result.payer)).toBe(true)
    expect(result.checkout).toBe(ARRANGEMENT_V4.checkout)
    expect(result.ledger).toBe(6500002)
    expect(result.totalStroops).toBe('90000000')
    expect(result.feeStroops).toBe('72383')
    expect(result.explorerUrl).toBe(
      `https://stellar.expert/explorer/testnet/tx/${result.txHash}`,
    )
    expect(result.contractUrl).toBe(
      `https://lab.stellar.org/r/testnet/contract/${ARRANGEMENT_V4.checkout}`,
    )
    expect(result.transfers.map((t) => [t.label, t.price])).toEqual([
      ['Drums', '20000000'],
      ['Bass', '30000000'],
      ['Keys', '40000000'],
    ])
  })

  test('fails cleanly when offline or when standing grants expire', async () => {
    await expect(
      executeLiveTestnetCheck({}, { isOnline: () => false }),
    ).rejects.toThrow(/offline/i)

    await expect(
      executeLiveTestnetCheck({}, { isOnline: () => true, nowSec: () => 1805470857 }),
    ).rejects.toThrow(/validity window/i)
  })

  test('surfaces Friendbot HTTP 429 and network errors clearly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('', { status: 429 })) as typeof fetch
    await expect(
      executeLiveTestnetCheck(
        {},
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => mockOrderDigests(),
        },
      ),
    ).rejects.toThrow(/rate-limiting/i)

    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as typeof fetch
    await expect(
      executeLiveTestnetCheck(
        {},
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => mockOrderDigests(),
        },
      ),
    ).rejects.toThrow(/Friendbot/i)
  })

  test('fails when Friendbot funding never becomes visible on RPC', async () => {
    await expect(
      executeLiveTestnetCheck(
        {},
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => mockOrderDigests(),
          fundAccount: async () => {},
          readBalance: async () => null,
          sleep: async () => {},
        },
      ),
    ).rejects.toThrow(/not visible on Soroban RPC/i)
  })

  test('maps simulation errors and preserves submitted txHash on failure or timeout', async () => {
    const burner = Keypair.random()
    const baseDeps = {
      isOnline: () => true,
      nowSec: () => FIXED_NOW,
      loadDigests: async () => mockOrderDigests(),
      createKeypair: () => burner,
      fundAccount: async () => {},
      readBalance: async () => '100000000000',
      sleep: async () => {},
    }

    await expect(
      executeLiveTestnetCheck({}, {
        ...baseDeps,
        simulateCheckout: async () => {
          throw new CheckoutError('RestoreRequired')
        },
      }),
    ).rejects.toThrow(/restoration/i)

    const knownHash = 'a'.repeat(64)
    const simOk = async (purchase: Purchase, digest: string, profile: Profile) => {
      const account = new Account(purchase.payer, '100')
      const rawTx = build(purchase, account, profile, FIXED_NOW - 5)
      return {
        txHash: knownHash,
        envelopeXdr: rawTx.toXDR(),
        feeStroops: '72383',
        sequence: '101',
        minTime: String(FIXED_NOW - 5),
        maxTime: String(FIXED_NOW + 895),
        archivedSorobanEntries: [],
        fresh: [false, false, false],
        digest,
        profile: profile.epoch,
        availableStroops: '99990000000',
      }
    }

    try {
      await executeLiveTestnetCheck({}, {
        ...baseDeps,
        simulateCheckout: simOk,
        broadcastCheckout: async () => ({ txHash: knownHash, status: 'PENDING' }),
        verifyHead: async () => 6500000,
        getTransaction: async (txHash) =>
          ({
            status: 'NOT_FOUND',
            txHash,
            latestLedger: 6500001,
            latestLedgerCloseTime: 1798610000,
            oldestLedger: 6499000,
            oldestLedgerCloseTime: 1798600000,
          }) as Awaited<ReturnType<ReturnType<typeof import('@stemproof/stellar').rpcServer>['_getTransaction']>>,
      })
      throw new Error('Expected timeout error')
    } catch (error) {
      expect(error).toBeInstanceOf(LiveCheckError)
      expect((error as LiveCheckError).txHash).toBe(knownHash)
      expect((error as LiveCheckError).explorerUrl).toBe(
        `https://stellar.expert/explorer/testnet/tx/${knownHash}`,
      )
    }

    try {
      await executeLiveTestnetCheck({}, {
        ...baseDeps,
        simulateCheckout: simOk,
        broadcastCheckout: async () => ({ txHash: knownHash, status: 'PENDING' }),
        verifyHead: async () => 6500000,
        getTransaction: async (txHash) =>
          ({
            status: 'FAILED',
            txHash,
            envelopeXdr: 'env',
            resultXdr: 'res',
            resultMetaXdr: 'meta',
            ledger: 6500002,
            latestLedger: 6500002,
            latestLedgerCloseTime: 1798610005,
            oldestLedger: 6499000,
            oldestLedgerCloseTime: 1798600000,
            feeBump: false,
          }) as Awaited<ReturnType<ReturnType<typeof import('@stemproof/stellar').rpcServer>['_getTransaction']>>,
      })
      throw new Error('Expected failed error')
    } catch (error) {
      expect(error).toBeInstanceOf(LiveCheckError)
      expect((error as LiveCheckError).message).toMatch(/failed on-chain/i)
      expect((error as LiveCheckError).txHash).toBe(knownHash)
    }
  })

  test('cancels cleanly when aborted', async () => {
    const controller = new AbortController()
    await expect(
      executeLiveTestnetCheck(
        { signal: controller.signal },
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => {
            controller.abort()
            return mockOrderDigests()
          },
        },
      ),
    ).rejects.toThrow(/cancelled/i)
  })
})
