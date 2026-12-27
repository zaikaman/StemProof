import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { StrKey, encodeBudgetPolicyScVal } from '../../packages/stellar/src/index'
import { expect, test } from './offline'
import { CATALOG } from '../../packages/stellar/src/deployment'
import { describeSmartAccountError } from '../../packages/stellar/src/smartAccountWallet'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

const require = createRequire(import.meta.url)
const { xdr } = require('../../packages/stellar/node_modules/@stellar/stellar-sdk') as {
  xdr: {
    LedgerHeader: new (fields: Record<string, unknown>) => { toXDR(): Uint8Array }
    StellarValue: new (fields: Record<string, unknown>) => unknown
    StellarValueExt: { stellarValueBasic(): unknown }
    LedgerHeaderExt: { v0(): unknown }
  }
}

test.describe('CAP-0071 campaign passkey smart accounts', () => {
  test('creates a passkey via virtual WebAuthn authenticator, enrolls a campaign account, keeps an offline revocation retryable', async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000)
    const { db, app } = await studioCatalog()
    const cdp = await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
      },
    })

    const fakeSmartAccount = StrKey.encodeContract(createHash('sha256').update('sa-e2e-1').digest())

    try {
      await workspaceHost(page, app)
      const mockLedger = CATALOG.firstLedger + 100
      // Intercept Soroban RPC + Horizon checkpoint for readOnChainBudget in isolated E2E.
      await page.route('https://horizon-testnet.stellar.org/**', async (route) => {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            sequence: mockLedger - 1,
            hash: 'aa'.repeat(32),
            protocol_version: 30,
          }),
        })
      })
      await page.route('https://soroban-testnet.stellar.org/**', async (route) => {
        const body = route.request().postDataJSON() as { id?: number; method?: string } | null
        if (body?.method === 'getNetwork') {
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: body.id ?? 1,
              result: {
                friendbotUrl: 'https://friendbot.stellar.org/',
                passphrase: 'Test SDF Network ; September 2015',
                protocolVersion: 30,
              },
            }),
          })
          return
        }
        if (body?.method === 'getHealth') {
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: body.id ?? 1,
              result: {
                status: 'healthy',
                latestLedger: mockLedger,
                oldestLedger: mockLedger - 18000,
                ledgerRetentionWindow: 120960,
              },
            }),
          })
          return
        }
        if (body?.method === 'getLatestLedger') {
          const closeTime = BigInt(Math.floor(Date.now() / 1000))
          const header = new xdr.LedgerHeader({
            ledgerVersion: 30,
            previousLedgerHash: Buffer.alloc(32, 0xaa),
            scpValue: new xdr.StellarValue({
              txSetHash: Buffer.alloc(32),
              closeTime,
              upgrades: [],
              ext: xdr.StellarValueExt.stellarValueBasic(),
            }),
            txSetResultHash: Buffer.alloc(32),
            bucketListHash: Buffer.alloc(32),
            ledgerSeq: mockLedger,
            totalCoins: 1000n,
            feePool: 0n,
            inflationSeq: 0,
            idPool: 0n,
            baseFee: 100,
            baseReserve: 5000000,
            maxTxSetSize: 1000,
            skipList: [Buffer.alloc(32), Buffer.alloc(32), Buffer.alloc(32), Buffer.alloc(32)],
            ext: xdr.LedgerHeaderExt.v0(),
          })
          const headerBytes = header.toXDR()
          const ledgerId = createHash('sha256').update(headerBytes).digest('hex')
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: body.id ?? 1,
              result: {
                id: ledgerId,
                protocolVersion: 30,
                sequence: mockLedger,
                closeTime: closeTime.toString(),
                headerXdr: Buffer.from(headerBytes).toString('base64'),
                metadataXdr:
                  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABiY4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAZABMS0AAAAPoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
              },
            }),
          })
          return
        }
        if (body?.method === 'simulateTransaction') {
          const budgetXdr = encodeBudgetPolicyScVal({
            cap: 150_000_000n,
            spent: 0n,
            maxPerOrder: 100_000_000n,
          }).toXDR('base64')
          await route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: body.id ?? 1,
              result: {
                latestLedger: mockLedger,
                minResourceFee: '100',
                results: [{ auth: [], xdr: budgetXdr }],
                transactionData: '',
              },
            }),
          })
          return
        }
        await route.abort()
      })

      await page.goto('http://localhost/#campaigns')
      await page.getByRole('button', { name: 'New campaign' }).click()
      await page.getByLabel('Client', { exact: true }).fill('Northstar Audio')
      await page.getByLabel('Campaign name').fill('Autumn Launch 2027')
      await page.getByLabel('Intended use (UTC)').fill('2027-06-01T12:00')
      await page.getByLabel('Music budget (XLM)').fill('15')
      await page.getByRole('button', { name: 'Save campaign' }).click()

      await expect(page.getByRole('heading', { name: 'Northstar Audio / Autumn Launch 2027' })).toBeVisible()
      await page.getByRole('button', { name: 'Passkey account' }).click()
      const dialog = page.getByRole('dialog', { name: /Campaign smart account \(CAP-0071\)/i })
      await expect(dialog).toBeVisible()

      await dialog.getByRole('button', { name: 'Create passkey' }).click()
      await expect(dialog.getByText('Passkey ready')).toBeVisible({ timeout: 15_000 })
      await expect(dialog.getByRole('button', { name: /Connect wallet to deploy|Deploy on Testnet/i })).toBeVisible()
      await dialog.getByText('CLI deploy command (advanced)').click()
      const contract = dialog.getByLabel('Allowed checkout contract')
      const deploy = dialog.locator('.sa-code-cmd')
      await contract.fill(fakeSmartAccount)
      await expect(deploy).toContainText('-AllowedContracts ' + fakeSmartAccount)
      await contract.fill(CATALOG.checkout)
      await expect(deploy).toContainText('-AllowedContracts ' + CATALOG.checkout)

      // Fill contract ID and enroll via simulated on-chain get_budget readback.
      await dialog.getByLabel('Or enroll an already-deployed Testnet contract ID (C-address)').fill(fakeSmartAccount)
      await dialog.getByRole('button', { name: 'Enroll smart account' }).click()
      await expect(dialog.getByText('Add delegate (Editor or Supervisor agent)')).toBeVisible({ timeout: 10_000 })
      await expect(dialog.getByText(/0 \/ 15 XLM/)).toBeVisible()

      // Verify single clean modal with zero scrollbars at desktop height (1440x900 dark).
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      const scrollMetrics = await dialog.evaluate((el) => {
        const inner = el.querySelector('.sa-dialog') as HTMLElement | null
        return {
          outerScroll: el.scrollHeight,
          outerClient: el.clientHeight,
          innerScroll: inner?.scrollHeight ?? 0,
          innerClient: inner?.clientHeight ?? 0,
        }
      })
      expect(scrollMetrics.innerScroll).toBeLessThanOrEqual(scrollMetrics.innerClient + 1)
      expect(scrollMetrics.outerScroll).toBeLessThanOrEqual(scrollMetrics.outerClient + 1)
      await page.screenshot({ path: '.local/ui-review/smart-account-modal-dark.png', animations: 'disabled' })
      await page.evaluate(() => document.documentElement.classList.remove('dark'))

      // Leave Delegate public key blank so one button auto-generates the browser agent key and adds the delegate.
      await dialog.getByRole('button', { name: 'Create & add delegate' }).click()
      await expect(dialog.getByText('Delegates (1)')).toBeVisible()
      await expect(dialog.getByText('Browser signer')).toBeVisible()
      await expect(dialog.getByText('Supervisor agent', { exact: true })).toBeVisible()
      await expect(dialog.getByText('Private offers locked')).toBeVisible()
      const key = dialog.getByRole('button', { name: 'Delegate public key' })
      await key.press('Enter')
      const inspector = page.getByRole('dialog', { name: 'Delegate public key' })
      await expect(inspector.locator('code')).toHaveText(/^[a-f0-9]{64}$/)
      await expect(inspector.getByRole('button', { name: 'Copy' })).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(inspector.getByRole('status')).toHaveText(/Copied\.|Copy unavailable\./)
      await page.keyboard.press('Tab')
      await expect(inspector.getByRole('button', { name: 'Close' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(key).toBeFocused()

      // Smart account auto-activates on enrollment; toggle off and back on to verify both states.
      await expect(dialog.getByRole('button', { name: 'Budget pinned' })).toBeVisible()
      await dialog.getByRole('button', { name: 'Budget pinned' }).click()
      await expect(dialog.getByRole('button', { name: 'Pin budget' })).toBeVisible()
      await dialog.getByRole('button', { name: 'Pin budget' }).click()
      await expect(dialog.getByRole('button', { name: 'Budget pinned' })).toBeVisible()

      await dialog.getByRole('button', { name: 'Revoke' }).click()
      await dialog.getByRole('button', { name: 'Confirm revoke' }).click()
      await expect(dialog.getByText('Paused locally', { exact: true })).toBeVisible()
      await expect(dialog.getByText('Browser signer')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Retry revocation' })).toBeVisible()
      await expect(dialog.getByText('Revoked', { exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Revoke' })).toBeHidden()
    } finally {
      await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId }).catch(() => {})
      await db.close()
    }
  })

  test('maps Soroban smart-account policy rejection error codes to clear messages', () => {
    expect(describeSmartAccountError('HostError: Error(Contract, #12)')).toMatch(/cumulative spend cap/i)
    expect(describeSmartAccountError('HostError: Error(Contract, #9)')).toMatch(/revoked/i)
    expect(describeSmartAccountError('HostError: Error(Contract, #10)')).toMatch(/expired/i)
    expect(describeSmartAccountError('HostError: Error(Contract, #7)')).toMatch(/allowlist/i)
    expect(describeSmartAccountError('HostError: Error(Contract, #15)')).toMatch(/root passkey approval/i)
  })
})
