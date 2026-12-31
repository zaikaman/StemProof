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
import {
  executeLiveTestnetCheck,
  LiveCheckError,
  runLiveTestnetCheck,
  type LiveCheckStage,
} from './liveCheck'

const mocks = vi.hoisted(() => ({
  loadWasmModule: vi.fn(),
}))

vi.mock('@stemproof/wasm-source', () => ({
  loadWasmModule: mocks.loadWasmModule,
}))

const FIXED_NOW = 1798610000
const originalFetch = globalThis.fetch
const wasmBytes = readFileSync('generated/stemproof_bg.wasm')

function mockOrderDigests() {
  initSync({ module: wasmBytes })
  return {
    termsDigest: (raw: Uint8Array) => licenseTermsDigest(raw),
    orderDigest: (raw: Uint8Array) => licenseOrderDigest(raw),
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  mocks.loadWasmModule.mockReset()
  mocks.loadWasmModule.mockImplementation(async () => wasmBytes)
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

  test('covers default loader retry, Friendbot statuses, and runLiveTestnetCheck', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW * 1000)

    // First wasm load fails; defaultLoadDigests must clear cached promise so retry succeeds.
    mocks.loadWasmModule.mockRejectedValueOnce(new Error('wasm load failed'))
    await expect(runLiveTestnetCheck()).rejects.toThrow(/wasm load failed/i)

    // Now defaultLoadDigests succeeds and default Friendbot handler surfaces HTTP 500.
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response('', { status: 500 })) as typeof fetch
    await expect(runLiveTestnetCheck()).rejects.toThrow(/HTTP 500/)

    // When caller aborts during Friendbot fetch, error maps to cancellation.
    const controller = new AbortController()
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      controller.abort()
      throw new DOMException('Aborted', 'AbortError')
    }) as typeof fetch
    await expect(runLiveTestnetCheck({ signal: controller.signal })).rejects.toThrow(/cancelled/i)

    // Offline navigator is rejected via defaultDeps().isOnline.
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await expect(runLiveTestnetCheck()).rejects.toThrow(/offline/i)
  })

  test('uses default sleep with abort and retries transient balance read errors', async () => {
    vi.useFakeTimers()
    try {
      const readBalance = vi
        .fn()
        .mockRejectedValueOnce(new Error('rpc lag'))
        .mockResolvedValueOnce('100000000000')
      const pending = executeLiveTestnetCheck(
        {},
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => mockOrderDigests(),
          fundAccount: async () => {},
          readBalance,
          simulateCheckout: async () => {
            throw new CheckoutError('Expired')
          },
        },
      )
      const expectation = expect(pending).rejects.toThrow(/expired/i)
      await vi.advanceTimersByTimeAsync(2000)
      await expectation
      expect(readBalance).toHaveBeenCalledTimes(2)

      const abortDuringSleep = new AbortController()
      const sleeping = executeLiveTestnetCheck(
        { signal: abortDuringSleep.signal },
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => mockOrderDigests(),
          fundAccount: async () => {},
          readBalance: async () => null,
        },
      )
      const abortExpectation = expect(sleeping).rejects.toThrow(/cancelled/i)
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(100)
      abortDuringSleep.abort()
      await abortExpectation

      const abortBeforeSleep = new AbortController()
      const preAborted = executeLiveTestnetCheck(
        { signal: abortBeforeSleep.signal },
        {
          isOnline: () => true,
          nowSec: () => FIXED_NOW,
          loadDigests: async () => mockOrderDigests(),
          fundAccount: async () => {},
          readBalance: async () => {
            abortBeforeSleep.abort()
            return null
          },
        },
      )
      await expect(preAborted).rejects.toThrow(/cancelled/i)
    } finally {
      vi.useRealTimers()
    }
  })

  test('covers default RPC deps for balance, head verification, and transaction polling', async () => {
    // Real Testnet ledger header 6536660 from fixtures/orbit/receipts/a/proof.json.
    const seq = 6536660
    const closeTime = '1798706962'
    const headId = '73400024bbe16bf21249be89ea922bf7893dc90f2f57bb31278a675e52e7bcb4'
    const prevHash = '9080e1dfd6d7bd412b550ea43caa055a8f849e1443bc75c5a8785601d4ecfc6d'
    const headerXdr =
      'AAAAHpCA4d/W171BK1UOpDyqBVqPhJ4UQ7x1xah4VgHU7Pxtw7G/Iz0zdFr2si1mmdYrW2eTCB5wjcLDJ+n4Fh5cod8AAAAAazYXEgAAAAAAAAADAAABostKIPMAAAAAqCTNGLyddQZNKZpbW6ykO8OqLzJpOBU9jC+btctt8DMAAABAjrhREHlrcR44iDr66pzr9ZvUcgFSTxqkPmDyhtXIzl7wIFrOtrwB4lllg7kbRNyzES1pacp+OP3q7AnPN1qSB1+B8cWvk6Zl9kGZ3l9cKSNBc3oVHYvY/y/H3whQRZuQYMDnLMWbaQZLIKOevspomI4JrgsvxOlOUG7dx6vtd0cAY73UDeC2s6dkAAAAAHXIkf1kXgAAAAAAAAAAABdYFwAAAGQATEtAAAAAyDhPo7ScHgSp5EmKtvPgyDLPQ0k18vWevMNd7hQw34vuE2LI/hn6ZRPzlPttoSn1spq7S71oRfO1pBvz74ZB8nrHl7r4JOtdrtxoWv8NVTOMS8YCiLtvaSApjWBbhbw5kNagLr30gwHyZqrZeJzjR4hxJnYj1fqpC48clitFun9VAAAAAA=='
    const metadataXdr =
      'AAAAAHNAACS74WvyEkm+ieqSK/eJPckPL1e7MSeKZ15S57y0AAAAHpCA4d/W171BK1UOpDyqBVqPhJ4UQ7x1xah4VgHU7Pxtw7G/Iz0zdFr2si1mmdYrW2eTCB5wjcLDJ+n4Fh5cod8AAAAAazYXEgAAAAAAAAADAAABostKIPMAAAAAqCTNGLyddQZNKZpbW6ykO8OqLzJpOBU9jC+btctt8DMAAABAjrhREHlrcR44iDr66pzr9ZvUcgFSTxqkPmDyhtXIzl7wIFrOtrwB4lllg7kbRNyzES1pacp+OP3q7AnPN1qSB1+B8cWvk6Zl9kGZ3l9cKSNBc3oVHYvY/y/H3whQRZuQYMDnLMWbaQZLIKOevspomI4JrgsvxOlOUG7dx6vtd0cAY73UDeC2s6dkAAAAAHXIkf1kXgAAAAAAAAAAABdYFwAAAGQATEtAAAAAyDhPo7ScHgSp5EmKtvPgyDLPQ0k18vWevMNd7hQw34vuE2LI/hn6ZRPzlPttoSn1spq7S71oRfO1pBvz74ZB8nrHl7r4JOtdrtxoWv8NVTOMS8YCiLtvaSApjWBbhbw5kNagLr30gwHyZqrZeJzjR4hxJnYj1fqpC48clitFun9VAAAAAAAAAACQgOHf1te9QStVDqQ8qgVaj4SeFEO8dcWoeFYB1Oz8bQAAAAAAAAAAAAAAAAAAAAA='
    vi.spyOn(Date, 'now').mockReturnValue(Number(closeTime) * 1000)

    const rpcFetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/ledgers/')) {
        return new Response(JSON.stringify({ sequence: seq - 1, hash: prevHash }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method?: string }
      const id = body.id ?? 1
      if (body.method === 'getNetwork') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              passphrase: ARRANGEMENT_V4.networkPassphrase,
              protocolVersion: ARRANGEMENT_V4.protocol,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (body.method === 'getHealth') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              status: 'healthy',
              oldestLedger: seq - 1000,
              latestLedger: seq,
              ledgerRetentionWindow: 2000,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (body.method === 'getLatestLedger') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              id: headId,
              protocolVersion: ARRANGEMENT_V4.protocol,
              sequence: seq,
              closeTime,
              headerXdr,
              metadataXdr,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (body.method === 'getLedgerEntries') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: { latestLedger: seq, entries: [] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (body.method === 'getTransaction') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              status: 'NOT_FOUND',
              latestLedger: seq,
              latestLedgerCloseTime: closeTime,
              oldestLedger: seq - 1000,
              oldestLedgerCloseTime: String(Number(closeTime) - 5000),
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('', { status: 404 })
    })
    globalThis.fetch = rpcFetch as typeof fetch

    await expect(
      executeLiveTestnetCheck(
        {},
        {
          isOnline: () => true,
          nowSec: () => Number(closeTime),
          loadDigests: async () => mockOrderDigests(),
          fundAccount: async () => {},
          sleep: async () => {},
        },
      ),
    ).rejects.toThrow(/not visible on Soroban RPC/i)
    expect(rpcFetch.mock.calls.length).toBeGreaterThan(0)

    const burner = Keypair.random()
    const knownHash = 'b'.repeat(64)
    const pollAbort = new AbortController()
    let sleepCalls = 0
    await expect(
      executeLiveTestnetCheck(
        { signal: pollAbort.signal },
        {
          isOnline: () => true,
          nowSec: () => Number(closeTime),
          loadDigests: async () => mockOrderDigests(),
          createKeypair: () => burner,
          fundAccount: async () => {},
          readBalance: async () => '100000000000',
          simulateCheckout: async (purchase, digest, profile) => {
            const rawTx = build(
              purchase,
              new Account(purchase.payer, '100'),
              profile,
              Number(closeTime) - 5,
            )
            return {
              txHash: knownHash,
              envelopeXdr: rawTx.toXDR(),
              feeStroops: '72383',
              sequence: '101',
              minTime: String(Number(closeTime) - 5),
              maxTime: String(Number(closeTime) + 895),
              archivedSorobanEntries: [],
              fresh: [false, false, false],
              digest,
              profile: profile.epoch,
              availableStroops: '99990000000',
            }
          },
          broadcastCheckout: async () => ({ txHash: knownHash, status: 'PENDING' }),
          sleep: async () => {
            sleepCalls++
            if (sleepCalls >= 2) pollAbort.abort()
          },
        },
      ),
    ).rejects.toThrow(/cancelled/i)
    expect(rpcFetch.mock.calls.some(([, init]) => String(init?.body ?? '').includes('getTransaction'))).toBe(true)
  })

  test('maps remaining checkout errors, rejects short payout lists, and skips stale ledger rows', async () => {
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

    const cases: Array<[unknown, RegExp]> = [
      [new CheckoutError('UntrustedNetwork'), /verify the live Stellar Testnet/i],
      [new CheckoutError('InsufficientFunds'), /balance was not yet visible/i],
      [new CheckoutError('NotYetValid'), /not valid yet/i],
      [new CheckoutError('UnknownOutcome'), /could not be confirmed automatically/i],
      [new CheckoutError('WalletRefused'), /WalletRefused/i],
      ['unexpected string', /Live Testnet check failed/i],
    ]
    for (const [err, pattern] of cases) {
      await expect(
        executeLiveTestnetCheck({}, {
          ...baseDeps,
          simulateCheckout: async () => {
            throw err
          },
        }),
      ).rejects.toThrow(pattern)
    }

    const knownHash = 'c'.repeat(64)
    let signedEnvelope = ''
    await expect(
      executeLiveTestnetCheck({}, {
        ...baseDeps,
        simulateCheckout: async (purchase, digest, profile) => {
          const rawTx = build(purchase, new Account(purchase.payer, '100'), profile, FIXED_NOW - 5)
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
        },
        broadcastCheckout: async (_profile, xdr) => {
          signedEnvelope = xdr
          return { txHash: knownHash, status: 'PENDING' }
        },
        verifyHead: async () => 6500005,
        getTransaction: vi
          .fn()
          .mockResolvedValueOnce({
            status: 'SUCCESS',
            txHash: knownHash,
            envelopeXdr: 'env',
            resultXdr: 'res',
            resultMetaXdr: 'meta',
            ledger: 6500004,
            latestLedger: 6500004,
            latestLedgerCloseTime: 1798610005,
            oldestLedger: 6499000,
            oldestLedgerCloseTime: 1798600000,
            feeBump: false,
          })
          .mockImplementationOnce(async () => ({
            status: 'SUCCESS',
            txHash: knownHash,
            envelopeXdr: signedEnvelope,
            resultXdr: 'res',
            resultMetaXdr: 'meta',
            ledger: 6500006,
            latestLedger: 6500006,
            latestLedgerCloseTime: 1798610006,
            oldestLedger: 6499000,
            oldestLedgerCloseTime: 1798600000,
            feeBump: false,
          })),
        verifyApplied: (_order, row) => ({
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
        }),
        summarizePayment: () => ({
          feeStroops: '72383',
          transfers: [],
        }),
      }),
    ).rejects.toThrow(/expected payouts/i)
  })
})
