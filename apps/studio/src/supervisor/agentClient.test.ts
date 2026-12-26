import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AgentHttpError,
  AmbiguousBroadcastError,
  assertChallengeWithinSession,
  encodeX402PaymentProof,
  fetchAgentBudget,
  fetchAgentProcurements,
  HumanApprovalRequiredError,
  loadAgentSessions,
  parseX402ChallengeHeader,
  pauseAgentDelegate,
  procureStemWithX402,
  QuarantinedDeliverableError,
  resolveAssetSymbol,
  saveAgentSession,
  setAgentSessionActive,
  submitQuarantineDecision,
  verifyProcurementReceipt,
  X402_PROTOCOL,
  type X402Challenge,
} from './agentClient'
import { db } from '../orders/db'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'

const originalFetch = globalThis.fetch

afterEach(async () => {
  globalThis.fetch = originalFetch
  await db.agentSessions.clear()
  vi.restoreAllMocks()
})

const makeSession = (overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({
  sessionId: '11111111-1111-4111-8111-111111111111',
  networkId: 'aa'.repeat(32),
  smartAccount: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
  delegateId: '11111111-1111-4111-8111-111111111111',
  delegatePubkey: 'bb'.repeat(32),
  maxPerOrder: '100000000',
  remainingCap: '150000000',
  requiredRightsMask: 1,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  active: true,
  createdAt: new Date().toISOString(),
  ...overrides,
})

const makeChallenge = (overrides: Partial<X402Challenge> = {}): X402Challenge => ({
  networkId: 'aa'.repeat(32),
  epoch: 'testnet-p30-20261226-v4-pq',
  checkout: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
  asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  amountUnits: '50000000',
  payee: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  requiredRightsMask: 1,
  orderDigest: 'cc'.repeat(32),
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  idempotencyKey: 'idem-1',
  ...overrides,
})

describe('agentClient x402 parser and bounded retry handler', () => {
  it('parses valid x402 challenge headers and rejects malformed headers', () => {
    const challenge = makeChallenge()
    const headers = new Headers({
      'X-Payment-Protocol': X402_PROTOCOL,
      'X-Payment-Challenge': JSON.stringify(challenge),
    })
    expect(parseX402ChallengeHeader(headers)).toEqual(challenge)
    expect(() => parseX402ChallengeHeader(new Headers())).toThrow(/Unsupported payment protocol/)
    expect(() =>
      parseX402ChallengeHeader(new Headers({ 'X-Payment-Protocol': X402_PROTOCOL })),
    ).toThrow(/Missing X-Payment-Challenge/)
    expect(() =>
      parseX402ChallengeHeader(
        new Headers({ 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': 'not-json' }),
      ),
    ).toThrow(/Malformed JSON/)

    const proof = encodeX402PaymentProof({
      txHash: 'dd'.repeat(32),
      profile: challenge.epoch,
      orderId: 'ee'.repeat(32),
    })
    expect(JSON.parse(atob(proof))).toEqual({
      txHash: 'dd'.repeat(32),
      profile: challenge.epoch,
      orderId: 'ee'.repeat(32),
    })
  })

  it('enforces session policy bounds before settling any challenge', () => {
    const session = makeSession()
    expect(() => assertChallengeWithinSession(makeChallenge(), session)).not.toThrow()
    expect(() => assertChallengeWithinSession(makeChallenge(), makeSession({ active: false }))).toThrow(
      HumanApprovalRequiredError,
    )
    expect(() =>
      assertChallengeWithinSession(makeChallenge({ amountUnits: '120000000' }), session),
    ).toThrow(/max per order/)
    expect(() =>
      assertChallengeWithinSession(makeChallenge({ amountUnits: '90000000' }), makeSession({ remainingCap: '50000000' })),
    ).toThrow(/remaining delegated/)
    expect(() =>
      assertChallengeWithinSession(makeChallenge({ requiredRightsMask: 0 }), session),
    ).toThrow(/rights mask/)
  })

  it('completes 402 -> single settle -> 200 approval, quarantines 422, stops on 409, and never auto-retries ambiguous broadcasts', async () => {
    const session = makeSession()
    await db.agentSessions.put(session)
    const challenge = makeChallenge()
    const baseInput = {
      session,
      stemId: 'Kick',
      idempotencyKey: 'idem-1',
      asset: challenge.asset,
      amountUnits: challenge.amountUnits,
      payee: challenge.payee,
      requiredRightsMask: 1,
      orderDigest: challenge.orderDigest,
    }
    const signal = new AbortController().signal

    // 1. 402 -> settle once -> 200 approved
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'challenged' }), {
          status: 402,
          headers: {
            'X-Payment-Protocol': X402_PROTOCOL,
            'X-Payment-Challenge': JSON.stringify(challenge),
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            procurementId: 'proc-1',
            state: 'approved',
            overall: 'pass',
            exitCode: 0,
            txHash: 'dd'.repeat(32),
            remainingCapUnits: '100000000',
            verificationReport: { schema: 'stemproof/review/2', overall: 'pass' },
          }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch

    const settle = vi.fn(async () => ({
      proof: { txHash: 'dd'.repeat(32), profile: challenge.epoch, orderId: 'ee'.repeat(32) },
    }))
    const approved = await procureStemWithX402(baseInput, settle, signal)
    expect(approved.state).toBe('approved')
    expect(approved.exitCode).toBe(0)
    expect(settle).toHaveBeenCalledTimes(1)
    expect((await db.agentSessions.get(session.sessionId))?.remainingCap).toBe('100000000')

    for (const change of [{ amountUnits: '1' }, { orderDigest: 'aa'.repeat(32) }, { requiredRightsMask: 3 }]) {
      const changed = new Response(null, {
        status: 402,
        headers: {
          'X-Payment-Protocol': X402_PROTOCOL,
          'X-Payment-Challenge': JSON.stringify({ ...challenge, ...change }),
        },
      })
      await expect(procureStemWithX402(baseInput, settle, signal, async () => changed))
        .rejects.toThrow('does not match the requested license')
    }
    const pending = Response.json({ state: 'verifying', procurementId: 'proc-1', txHash: 'dd'.repeat(32) }, { status: 202 })
    await expect(procureStemWithX402(baseInput, settle, signal, async () => pending))
      .rejects.toMatchObject({ procurementId: 'proc-1' })
    expect(settle).toHaveBeenCalledTimes(1)

    // 2. 402 -> ambiguous broadcast -> fails closed with NO retry
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ state: 'challenged' }), {
        status: 402,
        headers: {
          'X-Payment-Protocol': X402_PROTOCOL,
          'X-Payment-Challenge': JSON.stringify(challenge),
        },
      }),
    ) as unknown as typeof fetch
    const ambiguousSettle = vi.fn(async () => ({ ambiguous: true, txHash: 'ff'.repeat(32) }))
    await expect(procureStemWithX402(baseInput, ambiguousSettle, signal)).rejects.toBeInstanceOf(
      AmbiguousBroadcastError,
    )
    expect(ambiguousSettle).toHaveBeenCalledTimes(1)

    // 3. 402 -> 422 quarantine
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'challenged' }), {
          status: 402,
          headers: {
            'X-Payment-Protocol': X402_PROTOCOL,
            'X-Payment-Challenge': JSON.stringify(challenge),
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            procurementId: 'proc-2',
            overall: 'fail',
            findings: [{ check: 'audio', code: 'PCM_MISMATCH', status: 'fail' }],
            verificationReport: { schema: 'stemproof/review/2', overall: 'fail' },
          }),
          { status: 422 },
        ),
      ) as unknown as typeof fetch
    await expect(procureStemWithX402(baseInput, settle, signal)).rejects.toBeInstanceOf(
      QuarantinedDeliverableError,
    )

    // 4. 409 HUMAN_APPROVAL_REQUIRED -> zero settle calls
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          code: 'HUMAN_APPROVAL_REQUIRED',
          reason: 'private_offer',
          message: 'Private offer needs human approval.',
        }),
        { status: 409 },
      ),
    ) as unknown as typeof fetch
    const neverSettle = vi.fn()
    await expect(procureStemWithX402(baseInput, neverSettle, signal)).rejects.toBeInstanceOf(
      HumanApprovalRequiredError,
    )
    expect(neverSettle).not.toHaveBeenCalled()

    // 5. loadAgentSessions filters strictly by networkId
    await db.agentSessions.put({ ...session, sessionId: 'foreign-sess', networkId: 'ff'.repeat(32) })
    const scoped = await loadAgentSessions(session.networkId)
    expect(scoped.map((s) => s.sessionId)).toEqual([session.sessionId])

    // 6. pauseAgentDelegate sends server-side kill-switch request and surfaces auth failures
    const pauseFetch = vi.fn(async () => new Response(JSON.stringify({ paused: true, pausedAt: '2026-12-26T00:00:00Z', active: false }), { status: 200 }))
    expect((await pauseAgentDelegate(session.smartAccount, session.delegateId, true, signal, pauseFetch)).paused).toBe(true)
    expect(pauseFetch).toHaveBeenCalledWith(
      `/api/v4/agent-pay/delegates/${encodeURIComponent(session.smartAccount)}/${encodeURIComponent(session.delegateId)}/pause`,
      expect.objectContaining({ method: 'POST' }),
    )
    const unauthPause = vi.fn(async () => new Response('', { status: 403 }))
    await expect(pauseAgentDelegate(session.smartAccount, session.delegateId, false, signal, unauthPause)).rejects.toThrow(/owner/i)

    // 7. Additional API client helpers and asset resolution
    expect(resolveAssetSymbol('CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC')).toBe('XLM')
    expect(resolveAssetSymbol('CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA')).toBe('USDC')
    await saveAgentSession(session)
    await setAgentSessionActive(session.sessionId, false)
    expect((await db.agentSessions.get(session.sessionId))?.active).toBe(false)

    const okJson = (data: unknown) => vi.fn(async () => new Response(JSON.stringify(data), { status: 200 }))
    expect((await fetchAgentBudget(session.smartAccount, session.delegateId, signal, okJson({ remainingCapUnits: '50' }))).remainingCapUnits).toBe('50')
    expect(await fetchAgentProcurements(session.smartAccount, session.delegateId, signal, okJson({ procurements: [{ procurementId: 'p1' }] }))).toEqual([{ procurementId: 'p1' }])
    expect((await verifyProcurementReceipt('p1', signal, okJson({ state: 'approved' }))).state).toBe('approved')
    expect((await submitQuarantineDecision('p1', 'hold', 'note', signal, okJson({ state: 'quarantined' }))).state).toBe('quarantined')

    const errJson = (status: number) => vi.fn(async () => new Response(JSON.stringify({ error: 'boom' }), { status }))
    await expect(fetchAgentBudget(session.smartAccount, session.delegateId, signal, errJson(500))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(fetchAgentProcurements(session.smartAccount, session.delegateId, signal, errJson(401))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(verifyProcurementReceipt('p1', signal, errJson(404))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(submitQuarantineDecision('p1', 'request_replacement', 'bad', signal, errJson(409))).rejects.toThrow(/decision/)
  })
})
