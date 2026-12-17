import 'fake-indexeddb/auto'
import { Account, Keypair, Networks, Transaction, TransactionBuilder, Operation } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { connectSessionWallet, hasSessionWallet, resetSessionWallet } from './sessionWallet.ts'

describe('Testnet Session Wallet', () => {
  beforeEach(async () => {
    await resetSessionWallet()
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
    const unsigned = new TransactionBuilder(new Account(second.account, '42'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
      timebounds: { minTime: 1, maxTime: 1000 },
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: (await import('@stellar/stellar-sdk')).Asset.native(),
          amount: '1',
        }),
      )
      .build()
    const signedXdr = await second.sign(unsigned.toXDR())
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
})
