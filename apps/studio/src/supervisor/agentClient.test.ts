import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AgentHttpError,
  AmbiguousBroadcastError,
  assertChallengeWithinSession,
  cancelPendingCheckout,
  encodeX402PaymentProof,
  fetchAgentBudget,
  fetchAgentProcurements,
  fetchV4SaOfferings,
  HumanApprovalRequiredError,
  PreBroadcastError,
  VerifyingProcurementError,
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
import { findPendingCheckout, loadAgentLibrary } from './agentMix'
import { db } from '../orders/db'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'

const originalFetch = globalThis.fetch

afterEach(async () => {
  globalThis.fetch = originalFetch
  await db.agentSessions.clear()
  await db.pendingPayments.clear()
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

    // 8. fetchV4SaOfferings & verifyProcurementReceipt 202/422 branches + procureStemWithX402 401/402/timeout
    expect((await fetchV4SaOfferings(signal, okJson({ checkoutContract: 'C1', epoch: 'e1', offerings: [] }))).epoch).toBe('e1')
    await expect(fetchV4SaOfferings(signal, errJson(500))).rejects.toBeInstanceOf(AgentHttpError)
    const r202 = vi.fn(async () => new Response(JSON.stringify({ receiptState: 'pending', txHash: 'aa'.repeat(32), message: 'wait' }), { status: 202 }))
    expect((await verifyProcurementReceipt('p1', signal, r202)).state).toBe('verifying')
    const r422 = vi.fn(async () => new Response(JSON.stringify({ overall: 'fail', exitCode: 1, findings: [] }), { status: 422 }))
    expect((await verifyProcurementReceipt('p1', signal, r422)).state).toBe('quarantined')
    const r200Ok = vi.fn(async () => new Response(JSON.stringify({ state: 'approved', overall: 'pass', exitCode: 0 }), { status: 200 }))
    expect((await verifyProcurementReceipt('p1', signal, r200Ok)).state).toBe('approved')

    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'nope' }), { status: 401 })) as unknown as typeof fetch
    await expect(procureStemWithX402(baseInput, neverSettle, signal)).rejects.toThrow(/nope/)
    globalThis.fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'bad' }), { status: 402 })) as unknown as typeof fetch
    await expect(procureStemWithX402(baseInput, neverSettle, signal)).rejects.toThrow(/Unsupported payment protocol/)
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ state: 'challenged' }), {
        status: 402,
        headers: { 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': JSON.stringify(challenge) },
      }),
    ).mockResolvedValueOnce(
      new Response(JSON.stringify({ state: 'verifying', procurementId: 'pv1', txHash: 'aa'.repeat(32) }), { status: 202 }),
    ) as unknown as typeof fetch
    await expect(procureStemWithX402(baseInput, settle, signal)).rejects.toBeInstanceOf(VerifyingProcurementError)

    // 9. Remaining parser, session bounds, HTTP error, and replay branches
    expect(() =>
      parseX402ChallengeHeader(new Headers({ 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': 'null' })),
    ).toThrow(/JSON object/)
    expect(() =>
      parseX402ChallengeHeader(new Headers({ 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': '{}' })),
    ).toThrow(/missing required fields/)
    expect(() =>
      assertChallengeWithinSession(makeChallenge({ networkId: 'ff'.repeat(32) }), session),
    ).toThrow(/network/)
    expect(() =>
      assertChallengeWithinSession(makeChallenge(), makeSession({ expiresAt: new Date(Date.now() - 1000).toISOString() })),
    ).toThrow(HumanApprovalRequiredError)
    expect(() =>
      assertChallengeWithinSession(makeChallenge({ expiresAt: new Date(Date.now() - 1000).toISOString() }), session),
    ).toThrow(/expired/)

    expect(await setAgentSessionActive('does-not-exist', true)).toBeUndefined()
    await expect(fetchAgentBudget(session.smartAccount, session.delegateId, signal, errJson(401))).rejects.toThrow(/Connect and authenticate/)
    await expect(fetchAgentBudget(session.smartAccount, session.delegateId, signal, errJson(403))).rejects.toThrow(/does not own/)
    await expect(fetchAgentBudget(session.smartAccount, session.delegateId, signal, errJson(404))).rejects.toThrow(/boom/)
    await expect(pauseAgentDelegate(session.smartAccount, session.delegateId, true, signal, errJson(500))).rejects.toThrow(/pause state/)

    // procureStemWithX402 first-response branches: 409 non-escalation, 200 approved, 200 invalid, 422
    const resp = (status: number, body: unknown, headers?: HeadersInit) =>
      vi.fn(async () => new Response(JSON.stringify(body), { status, ...(headers ? { headers } : {}) }))
    await expect(
      procureStemWithX402(baseInput, neverSettle, signal, resp(409, { error: 'IDEMPOTENCY_CONFLICT' })),
    ).rejects.toThrow(/IDEMPOTENCY_CONFLICT/)
    expect(
      (await procureStemWithX402(baseInput, neverSettle, signal, resp(200, { procurementId: 'p200', state: 'approved', overall: 'pass', exitCode: 0 }))).state,
    ).toBe('approved')
    await expect(
      procureStemWithX402(baseInput, neverSettle, signal, resp(200, { state: 'verifying' })),
    ).rejects.toThrow(/Missing verified approval/)
    await expect(
      procureStemWithX402(baseInput, neverSettle, signal, resp(422, { procurementId: 'p422', overall: 'unknown' })),
    ).rejects.toBeInstanceOf(QuarantinedDeliverableError)

    // Challenge idempotencyKey mismatch, settle throwing, and second-response 500
    const chResp = (ch: X402Challenge) =>
      new Response(null, { status: 402, headers: { 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': JSON.stringify(ch) } })
    await expect(
      procureStemWithX402(baseInput, neverSettle, signal, async () => chResp(makeChallenge({ idempotencyKey: 'other' }))),
    ).rejects.toThrow(/idempotency key/)
    await expect(
      procureStemWithX402(baseInput, async () => { throw new Error('wallet closed') }, signal, async () => chResp(challenge)),
    ).rejects.toMatchObject({
      name: 'AmbiguousBroadcastError',
      message: 'Settlement interrupted before confirmation: wallet closed. Check orders before retrying.',
    })
    await expect(
      procureStemWithX402(
        baseInput,
        async () => {
          throw new Error('Smart account balance is 0 (5.5 needed). Fund the smart account in Campaigns -> Passkey account first.')
        },
        signal,
        async () => chResp(challenge),
      ),
    ).rejects.toMatchObject({
      name: 'AmbiguousBroadcastError',
      message:
        'Settlement interrupted before confirmation: Smart account balance is 0 (5.5 needed). Fund the smart account in Campaigns -> Passkey account first. Check orders before retrying.',
    })
    await expect(
      procureStemWithX402(
        baseInput,
        async () => { throw new Error('RPC timed out!  ') },
        signal,
        async () => chResp(challenge),
      ),
    ).rejects.toMatchObject({
      name: 'AmbiguousBroadcastError',
      message: 'Settlement interrupted before confirmation: RPC timed out! Check orders before retrying.',
    })
    await expect(
      procureStemWithX402(
        baseInput,
        async () => { throw new Error('   ') },
        signal,
        async () => chResp(challenge),
      ),
    ).rejects.toMatchObject({
      name: 'AmbiguousBroadcastError',
      message: 'Settlement interrupted before confirmation. Check orders before retrying.',
    })
    await expect(
      procureStemWithX402(
        baseInput,
        settle,
        signal,
        vi.fn()
          .mockResolvedValueOnce(chResp(challenge))
          .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'settlement failed' }), { status: 500 })),
      ),
    ).rejects.toThrow(/settlement failed/)

    // 10. Non-JSON error bodies & challenge.items matching (covers remaining 8 anonymous callbacks)
    const badJson = (status: number) => vi.fn(async () => new Response('not-json', { status }))
    await expect(fetchV4SaOfferings(signal, badJson(500))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(verifyProcurementReceipt('p1', signal, badJson(500))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(fetchAgentBudget(session.smartAccount, session.delegateId, signal, badJson(404))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(fetchAgentBudget(session.smartAccount, session.delegateId, signal, badJson(500))).rejects.toBeInstanceOf(AgentHttpError)
    await expect(procureStemWithX402(baseInput, neverSettle, signal, badJson(409))).rejects.toThrow(/conflict/)
    await expect(procureStemWithX402(baseInput, neverSettle, signal, badJson(500))).rejects.toThrow(/HTTP 500/)
    await expect(
      procureStemWithX402(
        baseInput,
        settle,
        signal,
        vi.fn()
          .mockResolvedValueOnce(chResp(challenge))
          .mockResolvedValueOnce(new Response('not-json', { status: 502 })),
      ),
    ).rejects.toThrow(/HTTP 502/)

    const item = { source: 'aa'.repeat(32), payee: challenge.payee, price: challenge.amountUnits }
    const itemInput = { ...baseInput, items: [item] }
    const itemChallenge = { ...challenge, items: [item] }
    await expect(
      procureStemWithX402(
        itemInput,
        settle,
        signal,
        vi.fn()
          .mockResolvedValueOnce(chResp(itemChallenge))
          .mockResolvedValueOnce(new Response(JSON.stringify({ procurementId: 'pi', state: 'approved', overall: 'pass', exitCode: 0 }), { status: 200 })),
      ),
    ).resolves.toMatchObject({ state: 'approved' })
  })

  it('auto-cancels challenged rows on PreBroadcastError and blocks canceling while local recovery is pending', async () => {
    const session = makeSession()
    const challenge = makeChallenge()
    const input = {
      session,
      stemId: 'Dew Point / Still Pool',
      idempotencyKey: 'idem-1',
      asset: challenge.asset,
      amountUnits: challenge.amountUnits,
      payee: challenge.payee,
      requiredRightsMask: 1,
      orderDigest: challenge.orderDigest,
    }
    const signal = new AbortController().signal

    // PreBroadcastError cancels the exact server procurementId and rethrows PreBroadcastError (not AmbiguousBroadcastError)
    const cancelFetcher = vi.fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d', state: 'challenged' }), {
          status: 402,
          headers: { 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': JSON.stringify(challenge) },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'refused', resolutionNote: 'Aborted before broadcast' }), { status: 200 }),
      )
    await expect(
      procureStemWithX402(
        input,
        async () => { throw new PreBroadcastError('Smart account balance is 0 XLM (5.5 XLM needed).') },
        signal,
        cancelFetcher,
      ),
    ).rejects.toBeInstanceOf(PreBroadcastError)
    expect(cancelFetcher).toHaveBeenNthCalledWith(
      2,
      '/api/v4/agent-pay/procurements/10094197-d9fd-4bd4-a8ef-8fa48600189d/decision',
      expect.objectContaining({ method: 'POST' }),
    )

    // If auto-cancel fails (e.g. offline), original error is preserved with a hint to cancel in Library
    const offlineCancelFetcher = vi.fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d', state: 'challenged' }), {
          status: 402,
          headers: { 'X-Payment-Protocol': X402_PROTOCOL, 'X-Payment-Challenge': JSON.stringify(challenge) },
        }),
      )
      .mockRejectedValueOnce(new Error('network down'))
    await expect(
      procureStemWithX402(
        input,
        async () => { throw new PreBroadcastError('Smart account balance is 0 XLM.') },
        signal,
        offlineCancelFetcher,
      ),
    ).rejects.toThrow(/10094197.*Library/)

    // cancelPendingCheckout refuses while a local pendingPayments record exists for the smart account
    await db.pendingPayments.put({
      smartAccount: session.smartAccount,
      wallet: 'GABC',
      orderId: 'ord-1',
      body: '{}',
      proof: { txHash: 'ab'.repeat(32), profile: challenge.epoch, orderId: challenge.orderDigest },
    })
    const neverFetch = vi.fn()
    await expect(
      cancelPendingCheckout({ procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d', smartAccount: session.smartAccount }, signal, neverFetch),
    ).rejects.toThrow(/pending recovery/i)
    expect(neverFetch).not.toHaveBeenCalled()
    await db.pendingPayments.clear()

    // loadAgentLibrary + findPendingCheckout match active checkouts by source and fallback title
    const future = new Date(Date.now() + 300_000).toISOString()
    const past = new Date(Date.now() - 1000).toISOString()
    const libFetcher = vi.fn(async () =>
      new Response(JSON.stringify({
        stems: [],
        pendingCheckouts: [
          {
            procurementId: 'expired-id', smartAccount: session.smartAccount, delegateId: session.delegateId,
            stemId: 'Dew Point', asset: challenge.asset, assetSymbol: 'XLM', amountUnits: '55000000',
            sources: ['src-a'], expiresAt: past, createdAt: past,
          },
          {
            procurementId: 'active-id', smartAccount: session.smartAccount, delegateId: session.delegateId,
            stemId: 'Dew Point', asset: challenge.asset, assetSymbol: 'XLM', amountUnits: '55000000',
            sources: ['src-a'], expiresAt: future, createdAt: future,
          },
        ],
      }), { status: 200 }),
    )
    const snapshot = await loadAgentLibrary(libFetcher, signal)
    expect(snapshot.stems).toEqual([])
    expect(
      findPendingCheckout(
        [{ title: 'Dew Point', grant: { source: 'src-a' } }] as never,
        snapshot.pendingCheckouts,
        session.smartAccount,
      )?.procurementId,
    ).toBe('active-id')
    expect(
      findPendingCheckout(
        [{ title: 'Dew Point', grant: { source: 'src-other' } }] as never,
        [{ ...snapshot.pendingCheckouts[1]!, sources: [] }],
        session.smartAccount,
      )?.procurementId,
    ).toBe('active-id')
  })
})
