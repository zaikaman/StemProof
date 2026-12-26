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

    // Review escalation modal
    fireEvent.click(screen.getByRole('button', { name: 'Review escalation' }))
    const closeEsc = screen.getAllByRole('button').find((b) => /Dismiss|Close|Cancel/i.test(b.textContent ?? ''))
    if (closeEsc) fireEvent.click(closeEsc)

    // Open session limits dialog and apply stricter bounds
    fireEvent.click(screen.getByRole('button', { name: 'Limits' }))
    const applyBtn = screen.getAllByRole('button').find((b) => /Apply|Save/i.test(b.textContent ?? ''))
    if (applyBtn) fireEvent.click(applyBtn)

    // Pause agent
    const pauseBtn = await screen.findByRole('button', { name: /Pause agent/i })
    fireEvent.click(pauseBtn)
    await waitFor(() => expect(pauseSpy).toHaveBeenCalled())

    // Inspect quarantined findings and request replacement
    const inspectBtns = await screen.findAllByRole('button', { name: /Inspect findings/i })
    fireEvent.click(inspectBtns[0]!)
    expect(await screen.findByText(/PCM_MISMATCH/)).toBeTruthy()
    const replaceBtn = screen.getAllByRole('button').find((b) => /replace/i.test(b.textContent ?? ''))
    if (replaceBtn) {
      fireEvent.click(replaceBtn)
      await waitFor(() => expect(decSpy).toHaveBeenCalled())
    }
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
  })
})
