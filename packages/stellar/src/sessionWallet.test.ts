import { signingFixture } from './signingFixture.test-support.ts'
import 'fake-indexeddb/auto'
import { Account, Keypair, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { USDC_ISSUER } from './assets.ts'
import { connectSessionWallet, hasSessionWallet, resetSessionWallet } from './sessionWallet.ts'
import { TESTNET_HORIZON_URL } from './usdcSetup.ts'

const network = vi.hoisted(() => ({ balance: '0' as string | null }))
vi.mock('./network.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./network.ts')>()),
  verifiedNetworkHead: vi.fn(async () => 1),
  rpcServer: vi.fn(() => ({
    getLedgerEntries: vi.fn(async () => ({
      entries:
        network.balance === null
          ? []
          : [{ val: { type: 'account', account: { balance: { toString: () => network.balance } } } }],
    })),
  })),
}))

describe('Testnet Session Wallet', () => {
  beforeEach(async () => {
    await resetSessionWallet()
  })

  test('reset and reconnect invalidate stale handles before signing', async () => {
    const sign = vi.spyOn(crypto.subtle, 'sign')
    try {
      const first = await connectSessionWallet(vi.fn(), { autoFund: false })
      const next = await connectSessionWallet(vi.fn(), { autoFund: false })
      await expect(first.signMessage('stale')).rejects.toThrow('WalletChanged')
      const pending = expect(next.signMessage('reset during digest')).rejects.toThrow('WalletChanged')
      await resetSessionWallet()
      await pending
      await expect(next.signMessage('reset')).rejects.toThrow('WalletChanged')
      expect(sign).not.toHaveBeenCalled()
    } finally {
      sign.mockRestore()
    }
  })

  test('persists a single non-extractable Ed25519 key across reconnects and signs transactions + SEP-53 messages', async () => {
    expect(await hasSessionWallet()).toBe(false)
    const first = await connectSessionWallet(vi.fn(), { autoFund: false })
    expect(first.walletId).toBe('session')
    expect(first.account).toMatch(/^G[A-Z2-7]{55}$/)
    expect(await hasSessionWallet()).toBe(true)

    const second = await connectSessionWallet(vi.fn(), { autoFund: false })
    expect(second.account).toBe(first.account)

    // Verify transaction signature using Stellar SDK Keypair.verify
    const [unsigned, context] = signingFixture(second.account)
    await expect(second.sign(unsigned, { ...context, candidate: { ...context.candidate, profile: 'mainnet' } })).rejects.toThrow()
    const signedXdr = await second.sign(unsigned, context)
    const signedTx = new Transaction(signedXdr, Networks.TESTNET)
    expect(signedTx.signatures).toHaveLength(1)
    expect(
      Keypair.fromPublicKey(second.account).verify(
        signedTx.hash(),
        signedTx.signatures[0]!.signature,
      ),
    ).toBe(true)

    // Verify SEP-53 message and approval signatures
    const msg = 'StemProof: authorize unlist_stem\n' + second.account + '\nstem-1\n' + 'ab'.repeat(32)
    const msgSig = await second.signMessage(msg)
    expect(msgSig).toMatch(/^[a-f0-9]{128}$/)
    expect(
      Keypair.fromPublicKey(second.account).verifyMessage(
        Buffer.from(msg, 'utf8'),
        Buffer.from(msgSig, 'hex'),
      ),
    ).toBe(true)

    const digest = 'cd'.repeat(32)
    const approvalSig = await second.signApproval('publish stem', digest)
    expect(
      Keypair.fromPublicKey(second.account).verifyMessage(
        Buffer.from('StemProof: publish stem\n' + digest, 'utf8'),
        Buffer.from(approvalSig, 'hex'),
      ),
    ).toBe(true)

    // Disconnecting invalidates the handle without wiping IndexedDB
    await second.disconnect()
    await expect(second.signMessage('after-disconnect')).rejects.toThrow(/WalletChanged/)
    expect(await hasSessionWallet()).toBe(true)

    // Resetting creates a fresh keypair
    await resetSessionWallet()
    expect(await hasSessionWallet()).toBe(false)
    const fresh = await connectSessionWallet(vi.fn(), { autoFund: false })
    expect(fresh.account).not.toBe(first.account)
  })

  test('auto-funds an empty session wallet, sets up Testnet USDC, and reports balance and funded state', async () => {
    network.balance = '0'
    let friendbotCalls = 0
    let submitCalls = 0
    let hasUsdc = false
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('https://friendbot.stellar.org/')) {
        friendbotCalls++
        return new Response('ok', { status: 200 })
      }
      if (url.startsWith(`${TESTNET_HORIZON_URL}/accounts/`)) {
        return new Response(
          JSON.stringify({
            sequence: '10',
            balances: hasUsdc
              ? [
                  { asset_type: 'native', balance: '9998.0000000' },
                  {
                    asset_type: 'credit_alphanum4',
                    asset_code: 'USDC',
                    asset_issuer: USDC_ISSUER,
                    balance: '2.0000000',
                    is_authorized: true,
                  },
                ]
              : [{ asset_type: 'native', balance: '10000.0000000' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === `${TESTNET_HORIZON_URL}/transactions` && init?.method === 'POST') {
        submitCalls++
        hasUsdc = true
        return new Response(JSON.stringify({ hash: 'b'.repeat(64), ledger: 777 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    })
    try {
      const wallet = await connectSessionWallet(vi.fn())
      expect(friendbotCalls).toBe(1)
      expect(submitCalls).toBe(1)
      await expect(wallet.balance()).resolves.toBe('0')
      await expect(wallet.funded()).resolves.toBe(false)
      network.balance = '2500000'
      const fundedWallet = await connectSessionWallet(vi.fn())
      expect(friendbotCalls).toBe(1)
      expect(submitCalls).toBe(1)
      await expect(fundedWallet.balance()).resolves.toBe('2500000')
      await expect(fundedWallet.funded()).resolves.toBe(true)
      network.balance = null
      await expect(fundedWallet.funded()).resolves.toBe(false)
      expect(fetchSpy).toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  test('reports IndexedDB failures as missing wallets and tolerates funding failure', async () => {
    const openSpy = vi.spyOn(indexedDB, 'open')
    try {
      const failedOpen = { error: new Error('open failed'), onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest
      openSpy.mockReturnValueOnce(failedOpen)
      const pending = hasSessionWallet()
      ;(failedOpen.onerror as (() => void) | null)?.()
      await expect(pending).resolves.toBe(false)

      const getRequest = { result: undefined, error: new Error('read failed'), onerror: null, onsuccess: null }
      const tx = { objectStore: () => ({ get: () => getRequest }), onerror: null, oncomplete: null }
      const db = { transaction: () => tx, close: vi.fn() }
      const openRequest = { result: db, onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest
      openSpy.mockReturnValueOnce(openRequest)
      const readPending = hasSessionWallet()
      ;(openRequest.onsuccess as (() => void) | null)?.()
      await Promise.resolve()
      ;(getRequest.onerror as (() => void) | null)?.()
      await expect(readPending).resolves.toBe(false)

      const resetTx = { objectStore: () => ({ delete: vi.fn() }), error: new Error('clear failed'), onerror: null, oncomplete: null }
      const resetDb = { transaction: () => resetTx, close: vi.fn() }
      const resetOpen = { result: resetDb, onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest
      openSpy.mockReturnValueOnce(resetOpen)
      const resetPending = resetSessionWallet()
      ;(resetOpen.onsuccess as (() => void) | null)?.()
      await Promise.resolve()
      ;(resetTx.onerror as (() => void) | null)?.()
      await expect(resetPending).rejects.toThrow('clear failed')

      openSpy.mockRestore()
      network.balance = '0'
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('friendbot offline'))
      try {
        const wallet = await connectSessionWallet(vi.fn())
        expect(wallet.walletId).toBe('session')
        expect(fetchSpy).toHaveBeenCalled()
      } finally {
        fetchSpy.mockRestore()
      }

      // Tolerates Horizon failure during USDC auto-setup for an already-funded wallet,
      // and signs single-operation Testnet contract transactions.
      network.balance = '50000000'
      const horizonDown = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('horizon offline'))
      try {
        const wallet = await connectSessionWallet(vi.fn())
        expect(wallet.walletId).toBe('session')
        const single = new TransactionBuilder(new Account(wallet.account, '1'), {
          fee: '100',
          networkPassphrase: Networks.TESTNET,
        })
          .addOperation(Operation.setOptions({}))
          .setTimeout(30)
          .build()
        const signedXdr = await wallet.signContractTx!(single.toXDR(), Networks.TESTNET)
        expect(new Transaction(signedXdr, Networks.TESTNET).signatures).toHaveLength(1)
        await expect(wallet.signContractTx!(single.toXDR(), Networks.PUBLIC)).rejects.toThrow(/UntrustedNetwork/)
      } finally {
        horizonDown.mockRestore()
      }
    } finally {
      openSpy.mockRestore()
    }
  })
})
