// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Candidate, PayoutWallet, Profile, Purchase } from '@stemproof/stellar'

const mocks = vi.hoisted(() => ({
  inspect: vi.fn(),
  broadcast: vi.fn(),
}))

vi.mock('@stemproof/stellar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/stellar')>()
  return {
    ...actual,
    inspect: mocks.inspect,
    broadcast: mocks.broadcast,
  }
})

import { assertPaymentAttempt, submitCheckout, type SubmissionStage } from './submitCheckout'
import type { ReceiptClient, ReceiptStatus } from '../receipts/client'

import { ARRANGEMENT, HISTORICAL_ARRANGEMENT } from '../../../../packages/stellar/src/deployment'
const profile: Profile = ARRANGEMENT

const purchase = {
  networkId: profile.networkId,
  checkout: profile.checkout,
  nativeSac: profile.nativeSac,
  payer: 'GPAYER',
  orderId: '22'.repeat(32),
  items: [],
} as unknown as Purchase

const txHash = 'ab'.repeat(32)
const future = Math.floor(Date.now() / 1000) + 600
const candidate: Candidate = {
  txHash,
  envelopeXdr: 'unsigned-xdr',
  feeStroops: '100',
  sequence: '5',
  minTime: String(future - 600),
  maxTime: String(future),
  archivedSorobanEntries: [],
  fresh: [false],
  digest: '33'.repeat(32),
  profile: profile.epoch,
}

const pendingJob: ReceiptStatus = {
  profile: profile.epoch,
  txHash,
  state: 'pending_rpc',
  ledger: null,
  reason: null,
  retryAfterSeconds: null,
}

function makeCollector(overrides: Partial<ReceiptClient> = {}): ReceiptClient {
  return {
    ready: vi.fn(async () => true),
    register: vi.fn(async () => pendingJob),
    status: vi.fn(async () => pendingJob),
    bundle: vi.fn(async () => new Uint8Array([1])),
    ...overrides,
  } as unknown as ReceiptClient
}

function makeWallet(sign = vi.fn(async () => 'signed-xdr')): PayoutWallet {
  return {
    account: 'GPAYER',
    walletId: 'varial',
    walletName: 'Test Wallet',
    sign,
    signMessage: vi.fn(),
    signApproval: vi.fn(),
    funded: vi.fn(async () => true),
    balance: vi.fn(async () => '1000'),
    disconnect: vi.fn(async () => {}),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.inspect.mockReturnValue({
    txHash,
    envelopeXdr: 'unsigned-xdr',
    feeStroops: '100',
    sequence: '5',
    minTime: candidate.minTime,
    maxTime: candidate.maxTime,
    archivedSorobanEntries: [],
  })
  mocks.broadcast.mockResolvedValue(undefined)
})

describe('submitCheckout durable pre-send barrier', () => {
  it('rejects a changed transaction hash or sequence during recovery', () => {
    const saved = { txHash, quoteHash: txHash, sequence: '5' }
    expect(() => assertPaymentAttempt(saved, candidate)).not.toThrow()
    expect(() => assertPaymentAttempt(saved, { ...candidate, sequence: '6' })).toThrow()
    expect(() => assertPaymentAttempt(saved, { ...candidate, txHash: 'ff'.repeat(32) })).toThrow()
  })

  it('blocks recovery-only deployments and mismatched profiles before reservation or signing', async () => {
    const wallet = makeWallet()
    const reservePending = vi.fn()
    for (const deployment of [profile, HISTORICAL_ARRANGEMENT]) {
      await expect(submitCheckout({
        lockIntent: async () => async () => {},
        profile: deployment, purchase: { ...purchase, checkout: deployment.checkout },
        candidate: { ...candidate, profile: HISTORICAL_ARRANGEMENT.epoch },
        wallet, collector: makeCollector({}), reservePending, markStage: vi.fn(),
        cancelUnsigned: vi.fn(), recheckPreconditions: vi.fn(),
      })).rejects.toThrow()
    }
    expect(reservePending).not.toHaveBeenCalled()
    expect(wallet.sign).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })

  it('follows reserve -> register -> registered -> signing -> inspect -> recheck -> send_started -> broadcast', async () => {
    const order: string[] = []
    const collector = makeCollector({
      ready: vi.fn(async () => {
        order.push('ready')
        return true
      }),
      register: vi.fn(async () => {
        order.push('register')
        return pendingJob
      }),
    })
    const wallet = makeWallet(
      vi.fn(async () => {
        order.push('sign')
        return 'signed-xdr'
      }),
    )
    mocks.broadcast.mockImplementationOnce(async () => {
      order.push('broadcast')
    })
    const stages: SubmissionStage[] = []
    const result = await submitCheckout({
      lockIntent: async () => {
        order.push('lock')
        return async () => { order.push('remote-send') }
      },
      profile,
      purchase,
      candidate,
      wallet,
      collector,
      reservePending: async () => {
        order.push('reserve')
        stages.push('reserved')
      },
      markStage: async (_hash, stage) => {
        order.push('stage:' + stage)
        stages.push(stage)
      },
      cancelUnsigned: async () => {
        order.push('cancel')
      },
      recheckPreconditions: async () => {
        order.push('recheck')
      },
      onBeforeBroadcast: async () => {
        order.push('backup')
      },
    })
    expect(result).toEqual({ txHash, recoveredExisting: false })
    expect(stages).toEqual(['reserved', 'registered', 'signing', 'send_started'])
    expect(order).toEqual([
      'ready',
      'reserve',
      'register',
      'stage:registered',
      'lock',
      'stage:signing',
      'sign',
      'remote-send',
      'recheck',
      'stage:send_started',
      'backup',
      'broadcast',
    ])
    expect(mocks.broadcast).toHaveBeenCalledTimes(1)
  })

  it('aborts before reserving or signing when collector is unready', async () => {
    const reserve = vi.fn()
    const wallet = makeWallet()
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet,
        collector: makeCollector({ ready: vi.fn(async () => false) }),
        reservePending: reserve,
        markStage: vi.fn(),
        cancelUnsigned: vi.fn(),
        recheckPreconditions: vi.fn(),
      }),
    ).rejects.toThrow('Receipt collector is unavailable.')
    expect(reserve).not.toHaveBeenCalled()
    expect(wallet.sign).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })

  it('reads back job status after ambiguous PUT error and proceeds when committed', async () => {
    const wallet = makeWallet()
    const status = vi.fn(async () => pendingJob)
    const collector = makeCollector({
      register: vi.fn(async () => {
        throw new Error('network drop')
      }),
      status,
    })
    const cancel = vi.fn()
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet,
        collector,
        reservePending: vi.fn(),
        markStage: vi.fn(),
        cancelUnsigned: cancel,
        recheckPreconditions: vi.fn(),
      }),
    ).resolves.toEqual({ txHash, recoveredExisting: false })
    expect(status).toHaveBeenCalledWith(profile.epoch, txHash)
    expect(cancel).not.toHaveBeenCalled()
  })

  it('cancels unsigned reservation on denied or blocked registration with zero sends', async () => {
    const wallet = makeWallet()
    const cancel = vi.fn()
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet,
        collector: makeCollector({
          register: vi.fn(async () => ({ ...pendingJob, state: 'blocked' as const, reason: 'failed' })),
        }),
        reservePending: vi.fn(),
        markStage: vi.fn(),
        cancelUnsigned: cancel,
        recheckPreconditions: vi.fn(),
      }),
    ).rejects.toThrow('Receipt registration was blocked.')
    expect(cancel).toHaveBeenCalledWith(txHash)
    expect(wallet.sign).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()

    cancel.mockClear()
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet,
        collector: makeCollector({
          register: vi.fn(async () => {
            throw new Error('403')
          }),
          status: vi.fn(async () => {
            throw new Error('403')
          }),
        }),
        reservePending: vi.fn(),
        markStage: vi.fn(),
        cancelUnsigned: cancel,
        recheckPreconditions: vi.fn(),
      }),
    ).rejects.toThrow('Could not confirm receipt registration.')
    expect(cancel).toHaveBeenCalledWith(txHash)
    expect(wallet.sign).not.toHaveBeenCalled()
  })

  it('routes existing captured job directly to recovery without signing or broadcasting', async () => {
    const wallet = makeWallet()
    const markStage = vi.fn()
    const result = await submitCheckout({
        lockIntent: async () => async () => {},
      profile,
      purchase,
      candidate,
      wallet,
      collector: makeCollector({
        register: vi.fn(async () => ({ ...pendingJob, state: 'waiting_archive' as const, ledger: 123 })),
      }),
      reservePending: vi.fn(),
      markStage,
      cancelUnsigned: vi.fn(),
      recheckPreconditions: vi.fn(),
    })
    expect(result).toEqual({ txHash, recoveredExisting: true })
    expect(markStage).toHaveBeenCalledWith(txHash, 'send_started')
    expect(wallet.sign).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })

  it('keeps order locked when wallet callback fails or signed bytes mismatch or preconditions fail', async () => {
    const cancel = vi.fn()
    const failingWallet = makeWallet(vi.fn(async () => {
      throw new Error('callback lost')
    }))
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet: failingWallet,
        collector: makeCollector(),
        reservePending: vi.fn(),
        markStage: vi.fn(),
        cancelUnsigned: cancel,
        recheckPreconditions: vi.fn(),
      }),
    ).rejects.toThrow('callback lost')
    expect(cancel).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()

    // Changed signed hash.
    mocks.inspect
      .mockReturnValueOnce({
        txHash,
        envelopeXdr: 'unsigned-xdr',
        feeStroops: '100',
        sequence: '5',
        minTime: candidate.minTime,
        maxTime: candidate.maxTime,
      })
      .mockReturnValueOnce({
        txHash: 'ff'.repeat(32),
        envelopeXdr: 'signed-xdr',
        feeStroops: '100',
        sequence: '5',
        minTime: candidate.minTime,
        maxTime: candidate.maxTime,
      })
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet: makeWallet(),
        collector: makeCollector(),
        reservePending: vi.fn(),
        markStage: vi.fn(),
        cancelUnsigned: cancel,
        recheckPreconditions: vi.fn(),
      }),
    ).rejects.toThrow('Signed transaction hash does not match')
    expect(cancel).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()

    // Precondition failure after signing keeps lock and prevents broadcast.
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet: makeWallet(),
        collector: makeCollector(),
        reservePending: vi.fn(),
        markStage: vi.fn(),
        cancelUnsigned: cancel,
        recheckPreconditions: async () => {
          throw new Error('Insufficient funds')
        },
      }),
    ).rejects.toThrow('Insufficient funds')
    expect(cancel).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })

  it('blocks signing on a remote payer conflict and rolls back only the unsigned local row', async () => {
    const wallet = makeWallet()
    const cancelUnsigned = vi.fn()
    await expect(submitCheckout({
      profile, purchase, candidate, wallet, collector: makeCollector(),
      reservePending: vi.fn(), markStage: vi.fn(), cancelUnsigned, recheckPreconditions: vi.fn(),
      lockIntent: async () => { throw Error('Active checkout exists') },
    })).rejects.toThrow('Active checkout exists')
    expect(cancelUnsigned).toHaveBeenCalledWith(txHash)
    expect(wallet.sign).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })

  it('aborts before wallet prompt if journal commit for signing stage fails', async () => {
    const wallet = makeWallet()
    const cancel = vi.fn()
    await expect(
      submitCheckout({
        lockIntent: async () => async () => {},
        profile,
        purchase,
        candidate,
        wallet,
        collector: makeCollector(),
        reservePending: vi.fn(),
        markStage: async (_hash, stage) => {
          if (stage === 'signing') throw new Error('disk full')
        },
        cancelUnsigned: cancel,
        recheckPreconditions: vi.fn(),
      }),
    ).rejects.toThrow('disk full')
    expect(cancel).not.toHaveBeenCalled()
    expect(wallet.sign).not.toHaveBeenCalled()
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })
})
