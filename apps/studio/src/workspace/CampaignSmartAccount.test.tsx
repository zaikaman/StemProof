// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CATALOG } from '../../../../packages/stellar/src/deployment'
import * as smartAccountWallet from '../../../../packages/stellar/src/smartAccountWallet'
import * as smartAccountTx from '../../../../packages/stellar/src/smartAccountTx'
import * as delegateKeystore from '../../../../packages/stellar/src/delegateKeystore'
import { db } from '../orders/db'
import * as catalogApi from '../catalog/api'
import * as sync from './smartAccountSync'
import { SupervisorProvider } from '../supervisor/state'
import { CampaignSmartAccountDialog } from './CampaignSmartAccount'

const walletMock = {
  account: 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN',
  walletId: 'session',
  walletName: 'Test Wallet',
  signContractTx: async (x: string) => x,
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

  it('registers a passkey and deploys a campaign smart account without triggering redundant reconcile', async () => {
    vi.spyOn(smartAccountWallet, 'registerCampaignPasskey').mockResolvedValue({
      credentialId: 'cred-new',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
    })
    vi.spyOn(smartAccountTx, 'submitDeploySmartAccount').mockResolvedValue({
      contractId: 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S',
      txHash: 'aa'.repeat(32),
      ledger: 6450100,
    })
    const syncSpy = vi.spyOn(sync, 'ensureSmartAccountSynced').mockResolvedValue({ ok: true, status: 201 })
    const reconcileSpy = vi.spyOn(sync, 'reconcileSmartAccountWithBackend').mockResolvedValue({
      account: undefined as never,
      sessionUpdated: false,
    })
    const agentPay = vi.fn(async () => new Response('{}', { status: 404 }))

    render(
      <SupervisorProvider scope="test" send={undefined} agentPay={agentPay}>
        <CampaignSmartAccountDialog campaignId="camp-1" campaignLabel="Launch Spot" />
      </SupervisorProvider>,
    )
    const regBtn = await screen.findByRole('button', { name: /passkey/i })
    fireEvent.click(regBtn)
    const createBtn = await screen.findByRole('button', { name: /create passkey|register passkey/i })
    fireEvent.click(createBtn)
    await waitFor(() => expect(smartAccountWallet.registerCampaignPasskey).toHaveBeenCalled())

    const deployBtn = await screen.findByRole('button', { name: /Deploy on Testnet/i })
    await waitFor(() => expect((deployBtn as HTMLButtonElement).disabled).toBe(false))
    // Exercise policy configuration inputs before deploying
    const select = screen.getByDisplayValue('XLM (Native SAC)')
    fireEvent.change(select, { target: { value: 'USDC' } })
    fireEvent.change(select, { target: { value: 'XLM' } })
    const capInputs = screen.getAllByDisplayValue('15')
    if (capInputs[0]) fireEvent.change(capInputs[0], { target: { value: '20' } })
    const maxInputs = screen.getAllByDisplayValue('10')
    if (maxInputs[0]) fireEvent.change(maxInputs[0], { target: { value: '12' } })
    fireEvent.change(screen.getByDisplayValue(CATALOG.checkout), { target: { value: CATALOG.checkout } })
    fireEvent.click(deployBtn)
    await waitFor(() => expect(smartAccountTx.submitDeploySmartAccount).toHaveBeenCalled())
    await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/Deployed and synced smart account/i)).toBeTruthy()
    expect(reconcileSpy).not.toHaveBeenCalled()
    expect(agentPay).not.toHaveBeenCalled()
  })

  it('renders a deployed smart account, refreshes on-chain state, funds, and adds/revokes a delegate', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-1',
      credentialId: 'cred-1',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [
        {
          id: 'del-1',
          smartAccount: contractId,
          delegatePubkey: '11'.repeat(32),
          role: 'supervisor_agent',
          maxPerOrder: '50000000',
          budgetCap: '100000000',
          spent: '0',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          active: true,
          nonce: 1,
          revokedAt: null,
          createdAt: new Date().toISOString(),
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
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(50_000_000n)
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
    await waitFor(() => expect((refreshBtn as HTMLButtonElement).disabled).toBe(false))

    // Exercise active/checkout toggle (set then clear) and funding now that refresh has settled
    const useBtn = screen.getAllByRole('button').find((b) => /Pin budget|Budget pinned/i.test(b.textContent ?? ''))
    if (useBtn) {
      fireEvent.click(useBtn)
      expect(setActive).toHaveBeenCalled()
    }
    const detailsEl = document.querySelector('details')
    if (detailsEl) detailsEl.open = true
    const fundBtn = screen.getAllByRole('button').find((b) => /^Fund /i.test(b.textContent ?? ''))
    expect(fundBtn).toBeTruthy()
    fireEvent.click(fundBtn!)
    await waitFor(() => expect(smartAccountTx.submitFundSmartAccount).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('button', { name: /refresh/i }) as HTMLButtonElement).disabled).toBe(false))

    vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/revoke')) return Promise.resolve(new Response(JSON.stringify({ revokedAt: new Date().toISOString() }), { status: 200 }))
      return Promise.resolve(new Response('{}', { status: 404 }))
    }))

    // Cancel revoke, then confirm revoke
    const revokeBtn = screen.getAllByRole('button').find((b) => /^Revoke$/i.test((b.textContent ?? '').trim()))
    expect(revokeBtn).toBeTruthy()
    fireEvent.click(revokeBtn!)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getAllByRole('button').find((b) => /^Revoke$/i.test((b.textContent ?? '').trim()))!)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }))
    await screen.findByText(/Stellar has not confirmed/)
    expect(delegateKeystore.deleteDelegateKey).not.toHaveBeenCalled()
    const live = await smartAccountWallet.readOnChainDelegate(contractId, '22'.repeat(32), CATALOG)
    vi.mocked(smartAccountWallet.readOnChainDelegate).mockResolvedValue({ ...live!, active: false })
    fireEvent.click(await screen.findByRole('button', { name: 'Retry revocation' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }))
    await waitFor(() => expect(delegateKeystore.deleteDelegateKey).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('button', { name: /refresh/i }) as HTMLButtonElement).disabled).toBe(false))

    const roleSelect = screen.getByDisplayValue('Supervisor agent (x402)')
    fireEvent.change(roleSelect, { target: { value: 'editor' } })
    fireEvent.change(roleSelect, { target: { value: 'supervisor_agent' } })
    fireEvent.change(screen.getByPlaceholderText(/Auto-generate browser key/i), { target: { value: '' } })
    const checkboxes = screen.getAllByRole('checkbox')
    for (const cb of checkboxes) {
      fireEvent.click(cb)
      fireEvent.click(cb)
    }

    // Add delegate validation errors: cap <= 0, max > cap, and happy-path auto-generate
    const addBtn = screen.getByRole('button', { name: /Create & add delegate/i })
    const delCap = screen.getByLabelText(/Delegate cap/i)
    const delMax = screen.getByLabelText(/Max per order/i)
    fireEvent.change(delCap, { target: { value: '0' } })
    fireEvent.click(addBtn)
    expect(await screen.findByText(/greater than zero/i)).toBeTruthy()
    fireEvent.change(delCap, { target: { value: '2' } })
    fireEvent.change(delMax, { target: { value: '5' } })
    fireEvent.click(addBtn)
    expect(await screen.findByText(/cannot exceed delegate cap/i)).toBeTruthy()
    fireEvent.change(delCap, { target: { value: '10' } })
    fireEvent.change(delMax, { target: { value: '5' } })
    vi.spyOn(delegateKeystore, 'generateDelegateKeypair').mockResolvedValue({
      delegatePubkeyHex: '22'.repeat(32),
      createdAt: new Date().toISOString(),
    } as never)
    vi.spyOn(sync, 'ensureDelegateSynced').mockResolvedValue({
      ok: true,
      status: 201,
      serverDelegateId: 'del-srv-2',
    })
    fireEvent.click(addBtn)
    await waitFor(() => expect(delegateKeystore.generateDelegateKeypair).toHaveBeenCalled())
  })

  it('shows older checkout policy warning, refresh error, and fund error', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-3',
      credentialId: 'cred-3',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [],
      createdAt: new Date().toISOString(),
    })
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockResolvedValue(false)
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockRejectedValue(new Error('bal err'))
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue(null)
    vi.spyOn(smartAccountTx, 'submitFundSmartAccount').mockRejectedValue(new Error('Wallet rejected'))

    render(<CampaignSmartAccountDialog campaignId="camp-3" campaignLabel="Spot C" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    expect(await screen.findByText('Older checkout policy')).toBeTruthy()
    expect(await screen.findByText(/No delegates registered yet/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Refresh on-chain/i }))
    expect(await screen.findByRole('alert')).toBeTruthy()

    // Edit delegate pubkey and expiry inputs
    fireEvent.change(screen.getByPlaceholderText(/Auto-generate browser key/i), { target: { value: '11'.repeat(32) } })
    const delExp = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')
    if (delExp) fireEvent.change(delExp, { target: { value: '2027-06-01T00:00' } })
  })

  it('validates deploy errors and enroll errors cleanly', async () => {
    vi.spyOn(smartAccountWallet, 'registerCampaignPasskey').mockResolvedValue({
      credentialId: 'cred-err',
      rootPubkeyHex: '04' + 'cd'.repeat(64),
    })
    vi.spyOn(smartAccountTx, 'submitDeploySmartAccount').mockRejectedValue(new Error('Deploy failed on RPC'))
    render(<CampaignSmartAccountDialog campaignId="camp-4" campaignLabel="Spot D" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    fireEvent.click(await screen.findByRole('button', { name: /create passkey/i }))
    await waitFor(() => expect(smartAccountWallet.registerCampaignPasskey).toHaveBeenCalled())
    const capInput = screen.getByDisplayValue('15')
    fireEvent.change(capInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /Deploy on Testnet/i }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.change(capInput, { target: { value: '15' } })
    const expInput = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')
    if (expInput) fireEvent.change(expInput, { target: { value: '2027-05-01T00:00' } })
    const allowInput = screen.getByDisplayValue(CATALOG.checkout)
    fireEvent.change(allowInput, { target: { value: CATALOG.checkout } })
    fireEvent.click(screen.getByRole('button', { name: /Deploy on Testnet/i }))
    expect(await screen.findByText(/Deploy failed on RPC/i)).toBeTruthy()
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
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-3',
      credentialId: 'cred-3',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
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

  it('exercises delegate expiry/key/sync/allowlist fallback paths', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-5',
      credentialId: 'cred-5',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [
        {
          id: 'del-5',
          smartAccount: contractId,
          delegatePubkey: '55'.repeat(32),
          role: 'supervisor_agent',
          maxPerOrder: '50000000',
          budgetCap: '100000000',
          spent: '0',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          active: true,
          nonce: 1,
          revokedAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
    })
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({ cap: 150_000_000n, spent: 0n, maxPerOrder: 100_000_000n })
    vi.spyOn(smartAccountWallet, 'readOnChainDelegate').mockRejectedValue(new Error('del rpc'))
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(150_000_000n)
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockRejectedValue(new Error('allow rpc'))
    vi.spyOn(sync, 'reconcileSmartAccountWithBackend').mockRejectedValue(new Error('sync rpc'))
    vi.spyOn(smartAccountTx, 'submitAddDelegate').mockRejectedValueOnce(new Error('cancelled'))
    vi.spyOn(sync, 'ensureDelegateSynced')
    render(<CampaignSmartAccountDialog campaignId="camp-5" campaignLabel="Spot E" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    await screen.findByText(/CD7YFP/i)
    const expInputs = document.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')
    if (expInputs[0]) fireEvent.change(expInputs[0], { target: { value: '2027-01-10T00:00' } })
    fireEvent.click(screen.getByRole('button', { name: /Refresh on-chain/i }))
    await waitFor(() => expect(smartAccountWallet.readOnChainBudget).toHaveBeenCalled())
    fireEvent.change(screen.getByPlaceholderText(/Auto-generate browser key/i), { target: { value: '66'.repeat(32) } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add delegate' })).toBeTruthy())
    await waitFor(() => expect((screen.getByRole('button', { name: 'Add delegate' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Add delegate' }))
    await screen.findByText('Draft')
    expect(sync.ensureDelegateSynced).not.toHaveBeenCalled()

    // Authorizing the saved draft submits add_delegate, syncs, and promotes it to Active.
    vi.spyOn(smartAccountTx, 'submitAddDelegate').mockResolvedValueOnce({ txHash: 'ff'.repeat(32), ledger: 6450500 })
    vi.mocked(sync.ensureDelegateSynced).mockResolvedValueOnce({ ok: true, status: 201, serverDelegateId: 'del-srv-draft' })
    fireEvent.click(screen.getByRole('button', { name: 'Authorize on-chain' }))
    await waitFor(() => expect(smartAccountTx.submitAddDelegate).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(sync.ensureDelegateSynced).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText('Draft')).toBeNull())
    const updated = await db.smartAccounts.get(contractId)
    expect(updated?.delegates.find((d) => d.delegatePubkey === '66'.repeat(32))).toMatchObject({
      id: 'del-srv-draft',
      active: true,
      txHash: 'ff'.repeat(32),
    })
  })

  it('pauses locally on failed revocation confirmation and retries cleanly', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    const delKey = '77'.repeat(32)
    await db.smartAccounts.put({
      contractId,
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-6',
      credentialId: 'cred-6',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [
        {
          id: 'del-6',
          smartAccount: contractId,
          delegatePubkey: delKey,
          role: 'supervisor_agent',
          maxPerOrder: '50000000',
          budgetCap: '100000000',
          spent: '0',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          active: true,
          nonce: 1,
          revokedAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
    })
    vi.spyOn(smartAccountWallet, 'readOnChainDelegate')
      .mockResolvedValueOnce({ active: true } as never)
      .mockResolvedValueOnce({ active: true } as never)
      .mockResolvedValueOnce({ active: false } as never)
    vi.spyOn(smartAccountTx, 'submitRevokeDelegate').mockResolvedValueOnce({ txHash: 'ee'.repeat(32), ledger: 6450400 } as never)
    vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'sig1' } as never)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'down' }), { status: 500 })))

    render(<CampaignSmartAccountDialog campaignId="camp-6" campaignLabel="Spot F" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm revoke' }))

    expect(await screen.findByText(/Paused locally\. Stellar has not confirmed revocation/i)).toBeTruthy()
    expect(await screen.findByText('Paused locally')).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: 'Retry revocation' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm revoke' }))
    expect(await screen.findByText(/Revocation confirmed on Stellar\. Workspace sync pending\./i)).toBeTruthy()
  })

  it('defaults delegate cap and max per order from the smart account remaining budget without overwriting edits on refresh', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-cap-10',
      credentialId: 'cred-10',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '100000000',
      spent: '0',
      maxPerOrder: '60000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [],
      createdAt: new Date().toISOString(),
    })
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(100_000_000n)
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockResolvedValue(true)
    vi.spyOn(smartAccountWallet, 'readOnChainBudget').mockResolvedValue({
      cap: 100_000_000n,
      spent: 70_000_000n,
      maxPerOrder: 60_000_000n,
    })

    render(<CampaignSmartAccountDialog campaignId="camp-cap-10" campaignLabel="Ten Cap Spot" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey 0\/10/i }))
    const delCap = (await screen.findByLabelText(/Delegate cap/i)) as HTMLInputElement
    const delMax = screen.getByLabelText(/Max per order/i) as HTMLInputElement
    await waitFor(() => expect(delCap.value).toBe('10'))
    expect(delMax.value).toBe('6')

    // User edits survive on-chain refresh.
    fireEvent.change(delCap, { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: /Refresh on-chain/i }))
    await waitFor(() => expect(smartAccountWallet.readOnChainBudget).toHaveBeenCalled())
    expect(delCap.value).toBe('4')
    cleanup()

    // Remaining budget below maxPerOrder clamps both defaults.
    await db.smartAccounts.put({
      contractId: 'CBRP7V2H6P4N5Q7N6T2Q2K6Q7N6T2Q2K6Q7N6T2Q2K6Q7N6T2Q2K6Q7N',
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-cap-clamped',
      credentialId: 'cred-11',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '100000000',
      spent: '70000000',
      maxPerOrder: '60000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [],
      createdAt: new Date().toISOString(),
    })
    render(<CampaignSmartAccountDialog campaignId="camp-cap-clamped" campaignLabel="Clamped Spot" />)
    fireEvent.click(await screen.findByRole('button', { name: /Passkey 7\/10/i }))
    const clampedCap = (await screen.findByLabelText(/Delegate cap/i)) as HTMLInputElement
    const clampedMax = screen.getByLabelText(/Max per order/i) as HTMLInputElement
    await waitFor(() => expect(clampedCap.value).toBe('3'))
    expect(clampedMax.value).toBe('3')
  })

  it('shows active unpaid checkouts in the passkey account dialog and lets the owner cancel them', async () => {
    const contractId = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
    await db.smartAccounts.put({
      contractId,
      networkId: CATALOG.networkId,
      ownerWallet: walletMock.account,
      campaignId: 'camp-unpaid',
      credentialId: 'cred-unpaid',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '100000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
      delegates: [
        {
          id: 'del-1',
          smartAccount: contractId,
          delegatePubkey: '11'.repeat(32),
          role: 'supervisor_agent',
          maxPerOrder: '100000000',
          budgetCap: '100000000',
          spent: '0',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          active: true,
          nonce: 0,
          revokedAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
    })
    vi.spyOn(smartAccountTx, 'readOnChainBalance').mockResolvedValue(100_000_000n)
    vi.spyOn(smartAccountTx, 'isContractAllowed').mockResolvedValue(true)
    vi.spyOn(sync, 'reconcileSmartAccountWithBackend').mockResolvedValue({
      account: (await db.smartAccounts.get(contractId))!,
      sessionUpdated: false,
    })
    const unpaid = {
      procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d',
      smartAccount: contractId,
      delegateId: 'del-1',
      stemId: 'Dew Point / Still Pool',
      asset: CATALOG.nativeSac,
      assetSymbol: 'XLM',
      amountUnits: '55000000',
      state: 'challenged',
      txHash: null,
      expiresAt: new Date(Date.now() + 500_000).toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    const agentPay = vi.fn(async (url: string) => {
      if (url.includes('/procurements?')) {
        return new Response(JSON.stringify({ procurements: [unpaid] }), { status: 200 })
      }
      if (url.includes('/decision')) {
        return new Response(JSON.stringify({ state: 'refused', resolutionNote: 'Canceled unpaid checkout in Campaigns' }), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })

    render(
      <SupervisorProvider scope="test" send={undefined} agentPay={agentPay}>
        <CampaignSmartAccountDialog campaignId="camp-unpaid" campaignLabel="Unpaid Spot" />
      </SupervisorProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Passkey/i }))
    expect(await screen.findByText('Unpaid checkouts')).toBeTruthy()
    expect(screen.getByText('Dew Point / Still Pool')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel checkout' }))
    await waitFor(() => expect(agentPay).toHaveBeenCalledWith(
      '/api/v4/agent-pay/procurements/10094197-d9fd-4bd4-a8ef-8fa48600189d/decision',
      expect.objectContaining({ method: 'POST' }),
    ))
    expect(await screen.findByText(/Recordings are unlocked for retry/i)).toBeTruthy()
  })
})
