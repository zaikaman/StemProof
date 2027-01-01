import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { USDC_ISSUER } from './assets.ts'
import {
  assertUsdcSetupTransaction,
  buildTestnetUsdcSetupTx,
  ensureTestnetUsdcWithSigner,
  testnetUsdcStatus,
} from './usdcSetup.ts'

const usdc = new Asset('USDC', USDC_ISSUER)

function horizonAccount(balances: unknown[], sequence = '42') {
  return new Response(JSON.stringify({ sequence, balances }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('Testnet USDC setup', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('reports unfunded, missing trustline, unauthorized, and available balance', async () => {
    const account = Keypair.random().publicKey()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    fetchSpy.mockResolvedValueOnce(new Response('not found', { status: 404 }))
    await expect(testnetUsdcStatus(account)).resolves.toMatchObject({
      funded: false,
      hasTrustline: false,
      authorized: false,
      balanceStroops: 0n,
    })

    fetchSpy.mockResolvedValueOnce(horizonAccount([{ asset_type: 'native', balance: '10000.0000000' }]))
    await expect(testnetUsdcStatus(account)).resolves.toMatchObject({
      funded: true,
      hasTrustline: false,
      authorized: false,
      balanceStroops: 0n,
      sequence: '42',
    })

    fetchSpy.mockResolvedValueOnce(
      horizonAccount([
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: USDC_ISSUER,
          balance: '1.0000000',
          is_authorized: false,
        },
      ]),
    )
    await expect(testnetUsdcStatus(account)).resolves.toMatchObject({
      funded: true,
      hasTrustline: true,
      authorized: false,
      balanceStroops: 10_000_000n,
    })

    fetchSpy.mockResolvedValueOnce(
      horizonAccount([
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: USDC_ISSUER,
          balance: '2.5000000',
          selling_liabilities: '0.5000000',
          is_authorized: true,
        },
      ]),
    )
    await expect(testnetUsdcStatus(account)).resolves.toMatchObject({
      funded: true,
      hasTrustline: true,
      authorized: true,
      balanceStroops: 20_000_000n,
    })
  })

  test('builds trustline and top-up operations only when needed', async () => {
    const account = Keypair.random().publicKey()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    fetchSpy.mockResolvedValueOnce(horizonAccount([{ asset_type: 'native', balance: '10000.0000000' }]))
    const both = await buildTestnetUsdcSetupTx(account)
    expect(both?.needsTrustline).toBe(true)
    expect(both?.needsTopUp).toBe(true)
    const txBoth = assertUsdcSetupTransaction(account, both!.envelopeXdr)
    expect(txBoth.operations.map((op) => op.type)).toEqual(['changeTrust', 'pathPaymentStrictReceive'])
    expect(txBoth.operations[1]).toMatchObject({
      destination: account,
      destAmount: '2.0000000',
      sendMax: '20.0000000',
      path: [],
    })

    fetchSpy.mockResolvedValueOnce(
      horizonAccount([
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: USDC_ISSUER,
          balance: '0.5000000',
          is_authorized: true,
        },
      ]),
    )
    const topUp = await buildTestnetUsdcSetupTx(account, { minStroops: 10_000_000n })
    expect(topUp?.needsTrustline).toBe(false)
    expect(topUp?.needsTopUp).toBe(true)
    const txTopUp = assertUsdcSetupTransaction(account, topUp!.envelopeXdr)
    expect(txTopUp.operations.map((op) => op.type)).toEqual(['pathPaymentStrictReceive'])
    expect(txTopUp.operations[0]).toMatchObject({ destAmount: '1.5000000' })

    fetchSpy.mockResolvedValueOnce(
      horizonAccount([
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: USDC_ISSUER,
          balance: '2.0000000',
          is_authorized: true,
        },
      ]),
    )
    await expect(buildTestnetUsdcSetupTx(account)).resolves.toBeNull()

    fetchSpy.mockResolvedValueOnce(new Response('missing', { status: 404 }))
    await expect(buildTestnetUsdcSetupTx(account)).rejects.toThrow(/Fund this wallet/)

    fetchSpy.mockResolvedValueOnce(
      horizonAccount([
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: USDC_ISSUER,
          balance: '0.0000000',
          is_authorized: false,
        },
      ]),
    )
    await expect(buildTestnetUsdcSetupTx(account)).rejects.toThrow(/not authorized/)
  })

  test('rejects tampered setup transactions', () => {
    const account = Keypair.random().publicKey()
    const other = Keypair.random().publicKey()
    const wrongDest = new TransactionBuilder(new Account(account, '1'), {
      fee: '1000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: '10.0000000',
          destination: other,
          destAsset: usdc,
          destAmount: '1.0000000',
          path: [],
        }),
      )
      .setTimeout(60)
      .build()
    expect(() => assertUsdcSetupTransaction(account, wrongDest.toXDR())).toThrow(/ChangedTransaction/)

    const wrongAsset = new TransactionBuilder(new Account(account, '1'), {
      fee: '1000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.changeTrust({ asset: new Asset('EURC', USDC_ISSUER) }))
      .setTimeout(60)
      .build()
    expect(() => assertUsdcSetupTransaction(account, wrongAsset.toXDR())).toThrow(/ChangedTransaction/)

    const extraOp = new TransactionBuilder(new Account(account, '1'), {
      fee: '1000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.changeTrust({ asset: usdc }))
      .addOperation(Operation.payment({ destination: other, asset: Asset.native(), amount: '1.0000000' }))
      .setTimeout(60)
      .build()
    expect(() => assertUsdcSetupTransaction(account, extraOp.toXDR())).toThrow(/ChangedTransaction/)
  })

  test('submits signed setup tx and maps Horizon errors cleanly', async () => {
    const kp = Keypair.random()
    const account = kp.publicKey()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    fetchSpy
      .mockResolvedValueOnce(horizonAccount([{ asset_type: 'native', balance: '10000.0000000' }]))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ hash: 'a'.repeat(64), ledger: 12345 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    const updated = await ensureTestnetUsdcWithSigner(account, async (xdr) => {
      const tx = assertUsdcSetupTransaction(account, xdr)
      tx.sign(kp)
      return tx.toXDR()
    })
    expect(updated).toEqual({
      status: 'updated',
      hash: 'a'.repeat(64),
      ledger: 12345,
      addedTrustline: true,
      toppedUp: true,
    })

    // Tampered signed tx rejected before submission
    fetchSpy.mockResolvedValueOnce(horizonAccount([{ asset_type: 'native', balance: '10000.0000000' }]))
    const malicious = new TransactionBuilder(new Account(account, '42'), {
      fee: '1000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: '1.0000000' }))
      .setTimeout(60)
      .build()
    malicious.sign(kp)
    await expect(ensureTestnetUsdcWithSigner(account, async () => malicious.toXDR())).rejects.toThrow(/ChangedTransaction/)

    // Horizon failure message mapping
    fetchSpy
      .mockResolvedValueOnce(horizonAccount([{ asset_type: 'native', balance: '10000.0000000' }]))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ extras: { result_codes: { transaction: 'tx_failed', operations: ['op_success', 'op_over_sendmax'] } } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      )
    await expect(
      ensureTestnetUsdcWithSigner(account, async (xdr) => {
        const tx = assertUsdcSetupTransaction(account, xdr)
        tx.sign(kp)
        return tx.toXDR()
      }),
    ).rejects.toThrow(/swap liquidity/i)

    // Non-JSON Horizon error response fallback
    fetchSpy
      .mockResolvedValueOnce(horizonAccount([{ asset_type: 'native', balance: '10000.0000000' }]))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
    await expect(
      ensureTestnetUsdcWithSigner(account, async (xdr) => {
        const tx = assertUsdcSetupTransaction(account, xdr)
        tx.sign(kp)
        return tx.toXDR()
      }),
    ).rejects.toThrow(/setup failed on Horizon/i)
  })
})
