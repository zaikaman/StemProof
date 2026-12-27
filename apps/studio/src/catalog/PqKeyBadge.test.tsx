// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ARRANGEMENT_V4_PQ, CATALOG } from '../../../../packages/stellar/src/deployment'
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES, bytesToHex, type PqKeyRecord } from '../../../../packages/stellar/src/pqKeys'
import * as pqKeysMod from '../../../../packages/stellar/src/pqKeys'
import * as pqTx from '../../../../packages/stellar/src/pqTx'
import * as stemproofWasm from '@stemproof/generated/stemproof.js'
import { db } from '../orders/db'
import * as catalogApi from './api'
import { PqKeyBadge } from './PqKeyStatus'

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

const makeKey = (overrides: Partial<PqKeyRecord> = {}): PqKeyRecord => ({
  keyId: 'ab'.repeat(32),
  owner: walletMock.account,
  networkId: CATALOG.networkId,
  deploymentEpoch: CATALOG.epoch,
  algorithm: 'ML-DSA-44',
  publicKey: new Uint8Array(PQ_PUBLIC_KEY_BYTES).fill(0x11),
  wrappedPrivateKey: new ArrayBuffer(16),
  salt: new Uint8Array(16).fill(1),
  iv: new Uint8Array(12).fill(2),
  popSig: '22'.repeat(PQ_SIGNATURE_BYTES),
  walletBindingSig: '33'.repeat(64),
  registeredOnChain: false,
  createdAt: new Date().toISOString(),
  ...overrides,
})

describe('PqKeyBadge', () => {
  beforeEach(async () => {
    await db.pqKeys.clear()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })))
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('opens dialog, estimates fee, verifies readback (missing/mismatch/match), and registers on Testnet', async () => {
    const key = makeKey()
    await db.pqKeys.put(key)

    const simSpy = vi.spyOn(pqTx, 'simulateRegisterPqKeyFee').mockResolvedValue({
      feeStroops: '12345',
      assembledXdr: 'AAAA',
      txHash: 'cc'.repeat(32),
    })
    const readSpy = vi.spyOn(pqTx, 'readOnChainPqKey')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('ff'.repeat(PQ_PUBLIC_KEY_BYTES))
      .mockResolvedValueOnce(bytesToHex(key.publicKey))
    const submitSpy = vi.spyOn(pqTx, 'submitRegisterPqKey').mockResolvedValue({
      txHash: 'dd'.repeat(32),
      ledger: 6450123,
      keyId: key.keyId,
      feeStroops: '12345',
      contractId: CATALOG.checkout,
    })
    const authSpy = vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)

    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))

    fireEvent.click(await screen.findByRole('button', { name: 'Estimate fee' }))
    await waitFor(() => expect(simSpy).toHaveBeenCalledWith(walletMock.account, key.publicKey, expect.any(Uint8Array), CATALOG))
    expect((await screen.findAllByText(/12345/)).length).toBeGreaterThan(0)

    const verifyBtn = screen.getByRole('button', { name: 'Verify get_pq_key' })
    fireEvent.click(verifyBtn)
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(1))
    expect(readSpy).toHaveBeenLastCalledWith(key.owner, key.keyId, CATALOG)
    expect(await screen.findByText(/Not registered on the active catalog contract yet/i)).toBeTruthy()

    fireEvent.click(verifyBtn)
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/did not match/i)).toBeTruthy()

    fireEvent.click(verifyBtn)
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(3))
    expect(await screen.findByText(/matches your local ML-DSA-44/i)).toBeTruthy()

    await db.pqKeys.put(makeKey({ registeredOnChain: false }))
    cleanup()
    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Register on Testnet' }))
    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith(walletMock, key.publicKey, expect.any(Uint8Array), CATALOG, expect.any(Function))
      expect(authSpy).toHaveBeenCalledWith(walletMock, 'register_pq_key', key.keyId, expect.objectContaining({ api: '/api/v3/', deployment: CATALOG }))
    })
    expect(await screen.findByText(/6450123/)).toBeTruthy()
  })

  it('validates passphrase before running self-test and handles RPC errors', async () => {
    await db.pqKeys.put(makeKey())
    vi.spyOn(pqTx, 'simulateRegisterPqKeyFee').mockRejectedValueOnce(new Error('rpc fail'))
    vi.spyOn(pqTx, 'readOnChainPqKey').mockRejectedValueOnce(new Error('read fail'))

    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Run ML-DSA-44 self-test' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/passphrase/i)

    fireEvent.click(screen.getByRole('button', { name: 'Estimate fee' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/rpc fail/i))

    fireEvent.click(screen.getByRole('button', { name: 'Verify get_pq_key' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/read fail/i))
  })

  it('blocks registry actions for legacy v4-pq keys and prompts rotation to the active catalog', async () => {
    await db.pqKeys.put(makeKey({
      networkId: ARRANGEMENT_V4_PQ.networkId,
      deploymentEpoch: ARRANGEMENT_V4_PQ.epoch,
      registeredOnChain: true,
    }))

    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(ARRANGEMENT_V4_PQ.checkout.slice(0, 6))
    expect(alert.textContent).toContain(CATALOG.checkout.slice(0, 6))
    expect((screen.getByRole('button', { name: 'Estimate fee' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Register on Testnet' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Verify get_pq_key' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Rotate PQ key' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('zeroes the unwrapped seed in finally during self-test even when signing throws', async () => {
    await db.pqKeys.put(makeKey())
    const secretSeed = new Uint8Array(32).fill(0x5a)
    vi.spyOn(pqKeysMod, 'unwrapPqSeed').mockResolvedValueOnce(secretSeed)
    vi.spyOn(stemproofWasm, 'pqSign').mockImplementationOnce(() => {
      throw new Error('sign boom')
    })

    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))
    fireEvent.change(screen.getByLabelText('PQ key passphrase'), { target: { value: 'test-passphrase' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run ML-DSA-44 self-test' }))

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/sign boom/i))
    expect(Array.from(secretSeed)).toEqual(Array.from({ length: 32 }, () => 0))
  })

  it('zeroes the generated seed in finally if key wrapping throws', async () => {
    const generatedSeed = new Uint8Array(32).fill(0x7c)
    vi.spyOn(crypto, 'getRandomValues').mockImplementationOnce(() => generatedSeed as never)
    vi.spyOn(stemproofWasm, 'pqKeyFromSeed').mockReturnValueOnce(JSON.stringify({
      keyId: 'ab'.repeat(32),
      publicKey: '11'.repeat(PQ_PUBLIC_KEY_BYTES),
    }))
    vi.spyOn(pqKeysMod, 'wrapPqSeed').mockRejectedValueOnce(new Error('wrap boom'))

    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))
    fireEvent.change(screen.getByLabelText('PQ key passphrase'), { target: { value: 'test-passphrase' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate ML-DSA-44 key' }))

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/wrap boom/i))
    expect(Array.from(generatedSeed)).toEqual(Array.from({ length: 32 }, () => 0))
  })
})
