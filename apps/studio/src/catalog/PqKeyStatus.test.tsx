// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES, bytesToHex, type PqKeyRecord } from '../../../../packages/stellar/src/pqKeys'
import * as pqTx from '../../../../packages/stellar/src/pqTx'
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
  algorithm: 'ML-DSA-44',
  publicKey: new Uint8Array(PQ_PUBLIC_KEY_BYTES).fill(0x11),
  popSig: '22'.repeat(PQ_SIGNATURE_BYTES),
  walletBindingSig: '33'.repeat(64),
  wrappedSeed: {
    version: 1,
    salt: 'AA',
    iv: 'BB',
    ciphertext: 'CC',
    iterations: 1000,
  },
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
      contractId: 'CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V',
    })
    vi.spyOn(catalogApi, 'authorize').mockResolvedValue({ nonceId: 'n1', signature: 'aa'.repeat(64) } as never)

    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))

    // Estimate fee
    fireEvent.click(await screen.findByRole('button', { name: 'Estimate fee' }))
    await waitFor(() => expect(simSpy).toHaveBeenCalled())
    expect((await screen.findAllByText(/12345/)).length).toBeGreaterThan(0)

    // Verify get_pq_key: missing, mismatch, match
    const verifyBtn = screen.getByRole('button', { name: 'Verify get_pq_key' })
    fireEvent.click(verifyBtn)
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/Not registered on-chain yet/i)).toBeTruthy()

    fireEvent.click(verifyBtn)
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/did not match/i)).toBeTruthy()

    fireEvent.click(verifyBtn)
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(3))
    expect(await screen.findByText(/matches your local ML-DSA-44/i)).toBeTruthy()

    // Already registered after match readback -> test registration directly on a fresh unregistered key
    await db.pqKeys.put(makeKey({ registeredOnChain: false }))
    cleanup()
    render(<PqKeyBadge />)
    fireEvent.click(await screen.findByRole('button', { name: /ML-DSA-44/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Register on Testnet' }))
    await waitFor(() => expect(submitSpy).toHaveBeenCalled())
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
})
