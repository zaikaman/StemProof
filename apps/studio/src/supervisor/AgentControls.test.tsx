// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as delegateKeystore from '../../../../packages/stellar/src/delegateKeystore'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { db } from '../orders/db'
import * as agentClient from './agentClient'
import { AgentControls } from './AgentControls'

const walletMock = {
  account: 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN',
  walletId: 'session',
  walletName: 'Test Wallet',
  sign: async (x: string) => x,
  disconnect: async () => {},
  signMessage: async () => 'aa'.repeat(64),
  signApproval: async () => 'aa'.repeat(64),
}

vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => ({ wallet: walletMock }),
}))

const session: AgentSessionRecord = {
  sessionId: '11111111-1111-4111-8111-111111111111',
  networkId: TESTNET.networkId,
  smartAccount: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
  delegateId: '11111111-1111-4111-8111-111111111111',
  delegatePubkey: 'bb'.repeat(32),
  maxPerOrder: '100000000',
  remainingCap: '150000000',
  requiredRightsMask: 1,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  active: true,
  createdAt: new Date().toISOString(),
}

describe('AgentControls', () => {
  beforeEach(async () => {
    await db.agentSessions.clear()
    await db.smartAccounts.clear()
    vi.spyOn(delegateKeystore, 'hasDelegateKey').mockResolvedValue(true)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders empty state when no delegate sessions exist', async () => {
    render(<AgentControls onActiveSessionChange={vi.fn()} />)
    expect(await screen.findByText('No delegate')).toBeTruthy()
  })

  it('loads budget and audit trail, toggles pause/resume, and inspects quarantined findings', async () => {
    await db.agentSessions.put(session)
    vi.spyOn(agentClient, 'fetchAgentBudget').mockResolvedValue({
      smartAccount: session.smartAccount,
      delegateId: session.delegateId,
      asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      assetSymbol: 'XLM',
      budgetCapUnits: '150000000',
      spentUnits: '20000000',
      remainingCapUnits: '130000000',
      maxPerOrderUnits: '100000000',
      requiredRightsMask: 1,
      paused: false,
      active: true,
      expiresAt: session.expiresAt,
      role: 'supervisor_agent',
      humanApprovalRequiredForPrivate: true,
    } as never)
    vi.spyOn(agentClient, 'fetchAgentProcurements').mockResolvedValue([
      {
        procurementId: 'proc-1',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-drums-1',
        idempotencyKey: 'idem-1',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        assetSymbol: 'XLM',
        amountUnits: '20000000',
        state: 'quarantined',
        txHash: 'cc'.repeat(32),
        exitCode: 1,
        findings: [{ check: 'audio', code: 'PCM_MISMATCH', status: 'fail', detail: 'Audio mismatch.' }],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: 'proc-2',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-bass-1',
        idempotencyKey: 'idem-2',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        assetSymbol: 'XLM',
        amountUnits: '20000000',
        state: 'approved',
        txHash: 'dd'.repeat(32),
        exitCode: 0,
        findings: [{ check: 'audio', code: 'PCM_MATCH', status: 'pass', detail: 'Match.' }],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ] as never)
    const pauseSpy = vi.spyOn(agentClient, 'pauseAgentDelegate').mockResolvedValue({ paused: true } as never)
    const decSpy = vi.spyOn(agentClient, 'submitQuarantineDecision').mockResolvedValue({ state: 'refused' } as never)

    const verifySpy = vi.spyOn(agentClient, 'verifyProcurementReceipt').mockResolvedValue({ state: 'approved' } as never)
    const onChange = vi.fn()
    const fetcher = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }))
    const procurements = [
      {
        procurementId: 'proc-1',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-drums-1',
        idempotencyKey: 'idem-1',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '20000000',
        state: 'quarantined',
        txHash: 'cc'.repeat(32),
        requiredRightsMask: 1,
        privateOffer: false,
        verificationReport: {
          schema: 'stemproof/review/2',
          overall: 'fail',
          exitCode: 1,
          findings: [{ check: 'audio', code: 'PCM_MISMATCH', status: 'fail', detail: 'Audio mismatch.' }],
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: 'proc-2',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-bass-1',
        idempotencyKey: 'idem-2',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '20000000',
        state: 'approved',
        txHash: 'dd'.repeat(32),
        requiredRightsMask: 1,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: 'proc-3',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-keys-1',
        idempotencyKey: 'idem-3',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '20000000',
        state: 'verifying',
        txHash: 'ee'.repeat(32),
        requiredRightsMask: 1,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: 'proc-4',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'custom-stem',
        idempotencyKey: 'idem-4',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '20000000',
        state: 'awaiting_human',
        escalationReason: 'private_offer',
        requiredRightsMask: 1,
        privateOffer: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]
    const { container } = render(
      <AgentControls
        onActiveSessionChange={onChange}
        agentFetch={fetcher}
        externalProcurements={procurements as never}
      />,
    )
    const summary = await waitFor(() => {
      const el = container.querySelector('summary')
      expect(el).toBeTruthy()
      return el!
    })
    fireEvent.click(summary)
    expect(await screen.findByText(/Lantern Steps/)).toBeTruthy()
    expect(screen.getByText('Quarantined')).toBeTruthy()
    expect(screen.getByText('Approved · Exit 0')).toBeTruthy()

    // Check now on verifying receipt
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(verifySpy).toHaveBeenCalled())

    // Review escalation modal and close
    fireEvent.click(screen.getByRole('button', { name: 'Review escalation' }))
    const escClose = await screen.findByRole('button', { name: 'Close' })
    fireEvent.click(escClose)

    // Open session limits dialog, edit bounds, and apply
    fireEvent.click(screen.getByRole('button', { name: 'Limits' }))
    const numInputs = screen.getAllByRole('textbox')
    if (numInputs[0]) fireEvent.change(numInputs[0], { target: { value: '8' } })
    const applyBtn = screen.getAllByRole('button').find((b) => /Apply|Save/i.test(b.textContent ?? ''))
    if (applyBtn) fireEvent.click(applyBtn)

    // Pause agent
    const pauseBtn = await screen.findByRole('button', { name: /Pause agent/i })
    fireEvent.click(pauseBtn)
    await waitFor(() => expect(pauseSpy).toHaveBeenCalled())

    // Inspect quarantined findings, enter note, hold, and request replacement
    const inspectBtns = await screen.findAllByRole('button', { name: /Inspect findings/i })
    fireEvent.click(inspectBtns[0]!)
    expect(await screen.findByText(/PCM_MISMATCH/)).toBeTruthy()
    const noteInput = screen.getByPlaceholderText(/Reason for hold/i)
    fireEvent.change(noteInput, { target: { value: 'Operator checked audio' } })
    const holdBtn = screen.getByRole('button', { name: 'Hold in quarantine' })
    fireEvent.click(holdBtn)
    await waitFor(() => expect(decSpy).toHaveBeenCalledWith('proc-1', 'hold', 'Operator checked audio', expect.anything(), fetcher))
    fireEvent.click((await screen.findAllByRole('button', { name: /Inspect findings/i }))[0]!)
    const replaceBtn = await screen.findByRole('button', { name: 'Request replacement' })
    fireEvent.click(replaceBtn)
    await waitFor(() => expect(decSpy).toHaveBeenCalledWith('proc-1', 'request_replacement', '', expect.anything(), fetcher))
    expect(screen.getAllByText(/No message was sent to the musician/i).length).toBeGreaterThanOrEqual(1)
    expect(await screen.findByText(/Manual follow-up required/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss follow-up' }))
    expect(screen.queryByText(/Manual follow-up required/i)).toBeNull()
  })

  it('handles 401/error states and renders pause/limit controls cleanly', async () => {
    await db.agentSessions.put({ ...session, active: false })
    vi.spyOn(agentClient, 'fetchAgentBudget').mockRejectedValue(
      new agentClient.AgentHttpError(500, 'Server down'),
    )
    vi.spyOn(agentClient, 'fetchAgentProcurements').mockResolvedValue([] as never)

    const fetcher = vi.fn(async () => new Response(JSON.stringify({}), { status: 500 }))
    render(<AgentControls onActiveSessionChange={vi.fn()} agentFetch={fetcher} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /Resume agent|Pause agent/i })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /Refresh agent budget/i }))

    // Pause/resume error branch
    vi.spyOn(agentClient, 'pauseAgentDelegate').mockRejectedValueOnce(new Error('Pause denied'))
    fireEvent.click(screen.getByRole('button', { name: /Resume agent/i }))
    expect(await screen.findByText(/Pause denied/i)).toBeTruthy()

    // Limits validation: <= 0 and > remaining cap, rights checkbox toggle, then valid save
    fireEvent.click(screen.getByRole('button', { name: 'Limits' }))
    const maxInput = screen.getByRole('textbox')
    fireEvent.change(maxInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save session limits' }))
    expect(await screen.findByText(/positive/i)).toBeTruthy()
    fireEvent.change(maxInput, { target: { value: '99' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save session limits' }))
    expect(await screen.findByText(/exceed remaining/i)).toBeTruthy()
    const checkboxes = screen.getAllByRole('checkbox')
    fireEvent.click(checkboxes[0]!)
    fireEvent.click(checkboxes[1]!)
    fireEvent.change(maxInput, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save session limits' }))
    expect(await screen.findByText(/Updated local session spending limits/i)).toBeTruthy()
  })

  it('switches multiple sessions, handles unknown findings, verifying states, and decision errors', async () => {
    const s2: AgentSessionRecord = {
      ...session,
      sessionId: '22222222-2222-4222-8222-222222222222',
      delegateId: '22222222-2222-4222-8222-222222222222',
      remainingCap: '80000000',
    }
    await db.agentSessions.put(session)
    await db.agentSessions.put(s2)
    const budgetPayload = {
      smartAccount: session.smartAccount,
      delegateId: session.delegateId,
      asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      assetSymbol: 'XLM',
      spentUnits: '0',
      remainingCapUnits: '150000000',
      effectiveCapUnits: '150000000',
      effectiveMaxPerOrderUnits: '100000000',
      requiredRightsMask: 1,
      humanApprovalRequiredForPrivate: true,
      paused: false,
      pausedAt: null,
      active: true,
    }
    const budgetSpy = vi.spyOn(agentClient, 'fetchAgentBudget')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(budgetPayload as never)
    const saveSpy = vi.spyOn(agentClient, 'saveAgentSession')
    vi.spyOn(agentClient, 'fetchAgentProcurements').mockResolvedValue([])
    vi.spyOn(agentClient, 'verifyProcurementReceipt')
      .mockResolvedValueOnce({ state: 'verifying' } as never)
      .mockResolvedValueOnce({ state: 'quarantined' } as never)
      .mockRejectedValueOnce(new Error('Receipt RPC down'))
    vi.spyOn(agentClient, 'submitQuarantineDecision').mockRejectedValueOnce(new Error('Decision failed'))

    const fetcher = vi.fn(async () => new Response('{}', { status: 200 }))
    const procs = [
      {
        procurementId: 'p-unk',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: null,
        idempotencyKey: 'u1',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '10000000',
        state: 'quarantined',
        verificationOverall: 'unknown',
        exitCode: 2,
        verificationReport: { schema: 'stemproof/review/2', overall: 'unknown', checks: [] },
        txHash: null,
        requiredRightsMask: 0,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: 'p-ver',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-keys-1',
        idempotencyKey: 'u2',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '10000000',
        state: 'verifying',
        txHash: 'ee'.repeat(32),
        requiredRightsMask: 1,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: 'p-ref',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'v4sa-drums-1',
        idempotencyKey: 'u3',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '10000000',
        state: 'refused',
        txHash: null,
        requiredRightsMask: 1,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]

    render(
      <AgentControls
        onActiveSessionChange={vi.fn()}
        agentFetch={fetcher}
        externalProcurements={procs as never}
      />,
    )
    expect(await screen.findByText(/will sync automatically when reconnected/i)).toBeTruthy()
    const select = await screen.findByRole('combobox')
    fireEvent.change(select, { target: { value: s2.sessionId } })

    const checkBtn = screen.getByRole('button', { name: 'Check now' })
    fireEvent.click(checkBtn)
    expect(await screen.findByText(/Still finalizing/i)).toBeTruthy()
    expect(checkBtn.hasAttribute('disabled')).toBe(false)

    // Hold the background refresh triggered by the quarantined response open
    // until after the next RPC failure to verify late refreshes never clear messages.
    let resolveDelayedBudget!: (value: never) => void
    const delayedBudget = new Promise<never>((resolve) => { resolveDelayedBudget = resolve })
    budgetSpy.mockReturnValueOnce(delayedBudget)

    fireEvent.click(checkBtn)
    expect(await screen.findByText(/held in quarantine/i)).toBeTruthy()
    expect(checkBtn.hasAttribute('disabled')).toBe(false)

    fireEvent.click(checkBtn)
    expect(await screen.findByText(/Receipt RPC down/i)).toBeTruthy()
    expect(checkBtn.hasAttribute('disabled')).toBe(false)

    const savesBeforeResolve = saveSpy.mock.calls.length
    resolveDelayedBudget(budgetPayload as never)
    await waitFor(() => expect(saveSpy.mock.calls.length).toBeGreaterThan(savesBeforeResolve))
    expect(screen.getByText(/held in quarantine/i)).toBeTruthy()
    expect(screen.getByText(/Receipt RPC down/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Inspect findings' }))
    expect(await screen.findByText(/No structured check entries/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hold in quarantine' }))
    expect(await screen.findByText(/Decision failed/i)).toBeTruthy()

    // Trigger online/offline window listeners, close escalation dialog, and poll catch path
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    vi.spyOn(delegateKeystore, 'hasDelegateKey').mockRejectedValueOnce(new Error('idb'))
    vi.spyOn(db.smartAccounts, 'get').mockRejectedValueOnce(new Error('idb'))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    // Exercise verifying auto-poll timer (L369-387)
    vi.useFakeTimers()
    try {
      const verifyPoll = vi.spyOn(agentClient, 'verifyProcurementReceipt').mockResolvedValueOnce({ state: 'approved' } as never)
      cleanup()
      render(
        <AgentControls
          onActiveSessionChange={vi.fn()}
          agentFetch={fetcher}
          externalProcurements={[procs[1]!] as never}
        />,
      )
      await vi.advanceTimersByTimeAsync(12_500)
      expect(verifyPoll).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes external escalation dialog cleanly', async () => {
    const onDismiss = vi.fn()
    const esc = new agentClient.HumanApprovalRequiredError({
      reason: 'private_offer',
      message: 'Approval needed',
      zeroSpend: true,
    })
    render(<AgentControls onActiveSessionChange={vi.fn()} escalation={esc} onDismissEscalation={onDismiss} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Keep blocked' }))
    expect(onDismiss).toHaveBeenCalled()
  })

  it('shows Cancel checkout on active unpaid challenged rows and marks expired ones', async () => {
    await db.agentSessions.put(session)
    vi.spyOn(agentClient, 'fetchAgentBudget').mockResolvedValue({
      smartAccount: session.smartAccount,
      delegateId: session.delegateId,
      asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      assetSymbol: 'XLM',
      spentUnits: '0',
      remainingCapUnits: '150000000',
      effectiveCapUnits: '150000000',
      effectiveMaxPerOrderUnits: '100000000',
      requiredRightsMask: 1,
      humanApprovalRequiredForPrivate: true,
      paused: false,
      pausedAt: null,
      active: true,
    } as never)
    vi.spyOn(agentClient, 'fetchAgentProcurements').mockResolvedValue([])
    const cancelSpy = vi.spyOn(agentClient, 'cancelPendingCheckout').mockResolvedValue({
      state: 'refused',
      resolutionNote: 'Canceled unpaid checkout in Supervisor',
    })
    const fetcher = vi.fn(async () => new Response('{}', { status: 200 }))
    const procs = [
      {
        procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'Dew Point / Still Pool',
        idempotencyKey: 'open-1',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '55000000',
        state: 'challenged',
        txHash: null,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        requiredRightsMask: 1,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        procurementId: '20094197-d9fd-4bd4-a8ef-8fa48600189d',
        smartAccount: session.smartAccount,
        delegateId: session.delegateId,
        stemId: 'Old Attempt',
        idempotencyKey: 'exp-1',
        asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
        amountUnits: '10000000',
        state: 'challenged',
        txHash: null,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        requiredRightsMask: 1,
        privateOffer: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]
    render(
      <AgentControls
        onActiveSessionChange={vi.fn()}
        agentFetch={fetcher}
        externalProcurements={procs as never}
      />,
    )
    expect(await screen.findByText('Expired')).toBeTruthy()
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel checkout' })
    expect(cancelButtons).toHaveLength(1)
    fireEvent.click(cancelButtons[0]!)
    await waitFor(() => expect(cancelSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d',
        smartAccount: session.smartAccount,
      }),
      expect.anything(),
      fetcher,
    ))
    expect(await screen.findByText(/Recordings are unlocked for retry/i)).toBeTruthy()
  })
})
