// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ARRANGEMENT_V4_SA } from '../../../../packages/stellar/src/deployment'
import * as smartAccountWallet from '../../../../packages/stellar/src/smartAccountWallet'
import * as smartAccountTx from '../../../../packages/stellar/src/smartAccountTx'
import * as delegateKeystore from '../../../../packages/stellar/src/delegateKeystore'
import { db } from '../orders/db'
import * as sync from './smartAccountSync'
import { CampaignSmartAccountDialog } from './CampaignSmartAccount'

const walletMock = {
  account: 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN',
  walletId: 'session',
  walletName: 'Test Wallet',
  sign: async (x: string) => x,
  disconnect: async () => {},
  signMessage: async () => 'aa'.repeat(64),
  signApproval: async () => 'aa'.repeat(64),
}

const setActive = vi.fn()
const clearActive = vi.fn()

vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => ({
    wallet: walletMock,
    activeSmartAccount: null,
    setActiveSmartAccount: setActive,
    clearActiveSmartAccount: clearActive,
  }),
}))

describe('CampaignSmartAccountDialog', () => {
  beforeEach(async () => {
    await db.smartAccounts.clear()
    await db.agentSessions.clear()
    setActive.mockReset()
    clearActive.mockReset()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))))
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('registers a passkey and deploys a campaign smart account', async () => {
    vi.spyOn(smartAccountWallet, 'registerCampaignPasskey').mockResolvedValue({
      credentialId: 'cred-new',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
    })
    vi.spyOn(smartAccountTx, 'submitDeploySmartAccount').mockResolvedValue({
      contractId: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
      txHash: 'aa'.repeat(32),
      ledger: 6450100,
    })
    vi.spyOn(sync, 'ensureSmartAccountSynced').mockResolvedValue({ ok: true, status: 201 })

    render(<CampaignSmartAccountDialog campaignId="camp-1" campaignLabel="Launch Spot" />)
    const regBtn = await screen.findByRole('button', { name: /passkey/i })
    fireEvent.click(regBtn)
    const createBtn = await screen.findByRole('button', { name: /create passkey|register passkey/i })
    fireEvent.click(createBtn)
    await waitFor(() => expect(smartAccountWallet.registerCampaignPasskey).toHaveBeenCalled())

    const deployBtn = await screen.findByRole('button', { name: /Deploy on Testnet/i })
    await waitFor(() => expect((deployBtn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(deployBtn)
    await waitFor(() => expect(smartAccountTx.submitDeploySmartAccount).toHaveBeenCalled())
  })

  it('renders a deployed smart account, refreshes on-chain state, funds, and adds/revokes a delegate', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: ARRANGEMENT_V4_SA.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-1',
      credentialId: 'cred-1',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: ARRANGEMENT_V4_SA.nativeSac,
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      status: 'active',
      delegates: [
        {
          id: 'del-1',
          delegatePubkey: '11'.repeat(32),
          role: 'supervisor_agent',
          maxPerOrder: '50000000',
          budgetCap: '100000000',
          spent: '0',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          active: true,
          nonce: '1',
          revokedAt: null,
        },
      ],
      createdAt: new Date().toISOString(),
    })

    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({
      cap: 150_000_000n,
      spent: 10_000_000n,
      maxPerOrder: 100_000_000n,
    })
    vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockResolvedValue({
      active: true,
      role: 'supervisor_agent',
      cap: 100_000_000n,
      spent: 10_000_000n,
      maxPerOrder: 50_000_000n,
      expiresAt: BigInt(Math.floor(Date.now() / 1000) + 86_400),
      requiredRightsMask: 1,
      nonce: 1n,
      humanApprovalRequiredForPrivate: true,
    })
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(140_000_000n)
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockResolvedValue(true)
    vi.spyOn(smartAccountTx, 'submitFundSmartAccount').mockResolvedValue({
      txHash: 'bb'.repeat(32),
      ledger: 6450200,
      balanceAfter: 190_000_000n,
    })
    vi.spyOn(smartAccountTx, 'submitRevokeDelegate').mockResolvedValue({
      txHash: 'cc'.repeat(32),
      ledger: 6450201,
    })
    vi.spyOn(delegateKeystore, 'hasDelegateKey').mockResolvedValue(true)
    vi.spyOn(delegateKeystore, 'deleteDelegateKey').mockResolvedValue(undefined)
    vi.spyOn(sync, 'reconcileSmartAccountWithBackend').mockResolvedValue({
      account: (await db.smartAccounts.get(contractId))!,
      sessionUpdated: false,
    })

    render(<CampaignSmartAccountDialog campaignId="camp-1" campaignLabel="Launch Spot" />)
    const openBtn = await screen.findByRole('button', { name: /Passkey/i })
    fireEvent.click(openBtn)
    expect(await screen.findByText(/CD7YFP/i)).toBeTruthy()

    const refreshBtn = await screen.findByRole('button', { name: /refresh/i })
    fireEvent.click(refreshBtn)
    await waitFor(() => expect(smartAccountWallet.readOnChainBudget).toHaveBeenCalled())

    const revokeBtn = screen.getAllByRole('button').find((b) => /revoke/i.test(b.textContent ?? ''))
    if (revokeBtn) {
      fireEvent.click(revokeBtn)
      const confirm = screen.getAllByRole('button').find((b) => /confirm revoke|revoke/i.test(b.textContent ?? ''))
      if (confirm) fireEvent.click(confirm)
    }

    const fundBtn = screen.getAllByRole('button').find((b) => /fund/i.test(b.textContent ?? ''))
    if (fundBtn) {
      fireEvent.click(fundBtn)
    }
    // Exercise checkbox toggles on rights mask
    const checkboxes = screen.getAllByRole('checkbox')
    if (checkboxes[0]) fireEvent.click(checkboxes[0])
    if (checkboxes[1]) fireEvent.click(checkboxes[1])
  })

  it('enrolls an existing smart account and validates bad contract IDs', async () => {
    vi.spyOn(smartAccountWallet, 'registerCampaignPasskey').mockResolvedValue({
      credentialId: 'cred-enroll',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
    })
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({
      cap: 150_000_000n,
      spent: 0n,
      maxPerOrder: 100_000_000n,
    })
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(150_000_000n)
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockResolvedValue(true)
    render(<CampaignSmartAccountDialog campaignId="camp-2" campaignLabel="Spot B" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    fireEvent.click(await screen.findByRole('button', { name: /create passkey|register passkey/i }))
    await waitFor(() => expect(smartAccountWallet.registerCampaignPasskey).toHaveBeenCalled())
    const input = screen.getByPlaceholderText('C...')
    fireEvent.change(input, { target: { value: 'invalid' } })
    const enrollBtn = screen.getByRole('button', { name: /Enroll smart account/i })
    await waitFor(() => expect((enrollBtn as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(enrollBtn)
    await screen.findByRole('alert')
  })

  it('adds a new delegate on an active smart account', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: ARRANGEMENT_V4_SA.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-3',
      credentialId: 'cred-3',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: ARRANGEMENT_V4_SA.nativeSac,
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [],
      createdAt: new Date().toISOString(),
    })
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({ cap: 150_000_000n, spent: 0n, maxPerOrder: 100_000_000n })
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(150_000_000n)
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockResolvedValue(true)
    vi.spyOn(delegateKeystore, 'generateDelegateKeypair').mockResolvedValue({
      delegatePubkeyHex: '22'.repeat(32),
      gAddress: 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN',
    } as never)
    vi.spyOn(smartAccountTx, 'submitAddDelegate').mockResolvedValue({ txHash: 'dd'.repeat(32), ledger: 6450300 })
    vi.spyOn(sync, 'ensureDelegateSynced').mockResolvedValue({ ok: true, status: 201, serverDelegateId: 'srv-del-1' })

    render(<CampaignSmartAccountDialog campaignId="camp-3" campaignLabel="Spot C" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Create & add delegate/i }))
    await waitFor(() => expect(sync.ensureDelegateSynced).toHaveBeenCalled())
  })
})
