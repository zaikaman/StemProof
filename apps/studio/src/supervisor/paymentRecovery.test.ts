// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { db } from '../orders/db'
import { assertDelegateActive, finishPayment, recoverPayments, reservePayment, type PendingPayment } from './paymentRecovery'

const smartAccount = 'CD7YFPRV4QN2ZYOZ7HYLQYGKM3QGN3PB2O65P4W2NFHZUGZBKHTW4F4S'
const wallet = 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN'
const delegateKey = 'bb'.repeat(32)

function payment(hash = 'aa'.repeat(32)): PendingPayment {
  return {
    smartAccount,
    wallet,
    orderId: 'order-1',
    body: JSON.stringify({ idempotencyKey: 'sv-1', orderDigest: 'cc'.repeat(32) }),
    proof: { txHash: hash, profile: 'v4-sa-testnet', orderId: 'cc'.repeat(32) },
  }
}

describe('delegated payment recovery journal', () => {
  beforeEach(async () => {
    await db.pendingPayments.clear()
    await db.smartAccounts.clear()
    await db.smartAccounts.put({
      contractId: smartAccount,
      networkId: TESTNET.networkId,
      campaignId: 'campaign-1',
      campaignLabel: 'Autumn',
      ownerWallet: wallet,
      credentialId: 'cred-1',
      rootPubkeyHex: 'dd'.repeat(65),
      asset: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
      assetSymbol: 'XLM',
      budgetCap: '100000000',
      maxPerOrder: '50000000',
      spent: '0',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      status: 'active',
      createdAt: new Date().toISOString(),
      delegates: [
        {
          id: 'del-1',
          smartAccount,
          delegatePubkey: delegateKey,
          role: 'supervisor_agent',
          maxPerOrder: '50000000',
          budgetCap: '100000000',
          spent: '0',
          requiredRightsMask: 1,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          humanApprovalRequiredForPrivate: true,
          nonce: 0,
          active: true,
          revokedAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.pendingPayments.clear()
    await db.smartAccounts.clear()
  })

  it('blocks paused or revoked delegates and prevents overlapping purchases', async () => {
    await db.smartAccounts.update(smartAccount, (acct) => {
      acct.delegates[0]!.active = false
    })
    await expect(assertDelegateActive(smartAccount, delegateKey)).rejects.toThrow(/paused or revoked/i)

    await db.smartAccounts.update(smartAccount, (acct) => {
      acct.delegates[0]!.active = true
    })
    const pending = payment()
    await reservePayment(pending, delegateKey)
    await expect(assertDelegateActive(smartAccount, delegateKey)).rejects.toThrow(/Recover the previous payment/)
    await expect(reservePayment(payment('ee'.repeat(32)), delegateKey)).rejects.toThrow(/Recover the previous payment/)
  })

  it.each(['pending', 'offline'])('recovers another campaign when the first is %s', async failure => {
    await db.pendingPayments.bulkAdd([
      payment(),
      { ...payment('dd'.repeat(32)), smartAccount: TESTNET.checkout, orderId: 'order-2', body: '{"idempotencyKey":"sv-2"}' },
    ])
    const [first, second] = await db.pendingPayments.where('wallet').equals(wallet).toArray()
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.body === first!.body) {
        if (failure === 'offline') throw Error('Offline')
        return Response.json({ error: 'CERTIFICATE_REQUIRED' }, { status: 409 })
      }
      return Response.json({ state: 'approved', txHash: second!.proof.txHash })
    })
    await expect(recoverPayments(wallet, fetcher, new AbortController().signal)).rejects.toThrow(first!.proof.txHash)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(await db.pendingPayments.toArray()).toEqual([first])
  })

  it('resubmits the exact saved proof and clears only on recognized terminal or verifying responses', async () => {
    const pending = payment()
    await reservePayment(pending, delegateKey)

    const retryable = vi.fn(async () => new Response(JSON.stringify({ txHash: pending.proof.txHash, state: 'challenged' }), { status: 503 }))
    await expect(recoverPayments(wallet, retryable, new AbortController().signal)).rejects.toThrow(/Do not pay again/)
    expect(await db.pendingPayments.get(smartAccount)).toBeDefined()

    const accepted = vi.fn(async (input: string, init?: RequestInit) => {
      expect(input).toBe('/api/v4/agent-pay/procure')
      expect(init?.body).toBe(pending.body)
      const headers = init?.headers as Record<string, string>
      expect(JSON.parse(atob(headers['X-Payment-Proof']!))).toEqual(pending.proof)
      return new Response(JSON.stringify({ txHash: pending.proof.txHash, state: 'verifying' }), { status: 202 })
    })
    await recoverPayments(wallet, accepted, new AbortController().signal)
    expect(accepted).toHaveBeenCalledTimes(1)
    expect(await db.pendingPayments.get(smartAccount)).toBeUndefined()

    await reservePayment(pending, delegateKey)
    await finishPayment(smartAccount, '00'.repeat(32))
    expect(await db.pendingPayments.get(smartAccount)).toBeDefined()
    await finishPayment(smartAccount, pending.proof.txHash)
    expect(await db.pendingPayments.get(smartAccount)).toBeUndefined()
  })
})
