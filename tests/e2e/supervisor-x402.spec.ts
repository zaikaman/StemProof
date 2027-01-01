import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { Keypair, StrKey } from '../../packages/stellar/src/index'
import { expect, test } from './offline'
import { ARRANGEMENT_V4_PQ } from '../../packages/stellar/src/deployment'
import { TESTNET_USDC } from '../../packages/stellar/src/assets'
import { agentPayRoutes } from '../../apps/workspace-service/src/agentPay'
import { runAdditiveMigrations } from '../../apps/workspace-service/src/migrations/runner'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test.describe('Supervisor x402 / MPP bounded agent procurement', () => {
  test('enforces auth, server-side pause, non-refunding quarantine, USDC symbol, escalation modal navigation, and captures UI review screenshots', async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const { db, app, sql } = await studioCatalog()
    await runAdditiveMigrations(sql, { target: 'testnet' })

    const ownerWallet = Keypair.random().publicKey()
    const ownerToken = randomBytes(32).toString('hex')
    await sql`insert into studio_workspaces(wallet) values (${ownerWallet}) on conflict do nothing`
    await sql`insert into studio_sessions values (${createHash('sha256').update(ownerToken).digest('hex')}, ${ownerWallet}, now() + interval '1 hour')`

    const smartAccount = StrKey.encodeContract(createHash('sha256').update('sa-x402-e2e').digest())
    const delegateId = randomUUID()
    const asset = TESTNET_USDC.contractId
    const payee = Keypair.random().publicKey()
    const future = new Date(Date.now() + 86_400_000).toISOString()

    await sql`
      insert into campaign_smart_accounts (
        contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
        asset, budget_cap, max_per_order, expires_at, status
      ) values (
        ${smartAccount}, ${ARRANGEMENT_V4_PQ.networkId}, ${ownerWallet}, ${'aa'.repeat(32)}, 'cred-x402',
        ${'04' + '11'.repeat(64)}, ${asset}, '150000000', '100000000', ${future}, 'active'
      )
    `
    await sql`
      insert into smart_account_delegates (
        id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
        required_rights_mask, human_approval_required_for_private, expires_at
      ) values (
        ${delegateId}, ${smartAccount}, ${'22'.repeat(32)}, 'supervisor_agent',
        '100000000', '150000000', 1, true, ${future}
      )
    `

    app.route(
      '/api/v4/agent-pay',
      agentPayRoutes(sql, {
        scope: {
          origin: 'http://localhost',
          networkId: ARRANGEMENT_V4_PQ.networkId,
          epoch: ARRANGEMENT_V4_PQ.epoch,
        },
        checkoutContract: ARRANGEMENT_V4_PQ.checkout,
        nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
        verifySettlementProof: async () => ({ ok: true }),
        verifyDeliverable: async (deliverable) => {
          if (deliverable?.briefJson.includes('TAMPERED')) {
            return {
              overall: 'fail',
              exitCode: 1,
              findings: [
                {
                  check: 'audio',
                  code: 'PCM_MISMATCH',
                  status: 'fail',
                  detail: 'Delivered WAV audio bytes do not match signed recipe.',
                },
              ],
              raw: {
                schema: 'stemproof/review/2',
                overall: 'fail',
                checks: [
                  {
                    check: 'audio',
                    code: 'PCM_MISMATCH',
                    status: 'fail',
                    detail: 'Delivered WAV audio bytes do not match signed recipe.',
                  },
                ],
              },
            }
          }
          return {
            overall: 'pass',
            exitCode: 0,
            findings: [
              {
                check: 'audio',
                code: 'PCM_MATCH',
                status: 'pass',
                detail: 'Sample-exact PCM matches signed grant.',
              },
            ],
            raw: {
              schema: 'stemproof/review/2',
              overall: 'pass',
              checks: [
                {
                  check: 'audio',
                  code: 'PCM_MATCH',
                  status: 'pass',
                  detail: 'Sample-exact PCM matches signed grant.',
                },
              ],
            },
          }
        },
      }),
    )

    try {
      await workspaceHost(page, app)
      // Attach authenticated Bearer session header for browser agent-pay calls in isolated E2E.
      await page.route('**/api/v4/agent-pay/**', async (route) => {
        const req = route.request()
        const headers = { ...req.headers(), authorization: `Bearer ${ownerToken}` }
        const response = await app.request(req.url(), {
          method: req.method(),
          headers,
          body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null,
        })
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        })
      })
      await page.route('**/api/v3/supervisor/capabilities', async (route) => {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            enabled: true,
            guest: 'e2e-guest',
            agentX402: true,
            protocol: 'x402-stellar/1',
            limits: { daily: 50, guest: 5, wallet: 15, concurrent: 3, timeout: 45000 },
            actions: ['search', 'preview', 'agent'],
          }),
        })
      })

      await page.goto('http://localhost/#supervisor')
      await page.getByRole('button', { name: /Agent budget|Agent active/ }).click()
      await expect(page.getByText('No delegate')).toBeVisible()

      const results = await page.evaluate(
        async ({ smartAccount, delegateId, asset, payee, epoch, networkId }) => {
          const listings = await (await fetch('/api/v3/stems?checkout=1')).json()
          const listing = listings.find((r: { grant: { asset: string; payee: string; allowedFlags: number } }) =>
            r.grant.asset === asset && r.grant.payee.startsWith('G') && (r.grant.allowedFlags & 3) === 3)
          const base = {
            smartAccount,
            delegateId,
            asset,
            payee,
            requiredRightsMask: 1,
            orderDigest: '33'.repeat(32),
          }
          const proof = (txHash: string) =>
            btoa(JSON.stringify({ txHash, profile: epoch, orderId: '44'.repeat(32) }))

          const p1 = { ...base, stemId: 'Approved Kick Loop', idempotencyKey: 'e2e-pass-1', amountUnits: '50000000' }
          const ch1 = await fetch('/api/v4/agent-pay/procure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(p1),
          })
          const ok1 = await fetch('/api/v4/agent-pay/procure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Payment-Proof': proof('aa'.repeat(32)) },
            body: JSON.stringify(p1),
          })

          const p2 = {
            ...base,
            stemId: 'Tampered Bass Stem',
            idempotencyKey: 'e2e-fail-1',
            amountUnits: '20000000',
            deliverable: {
              wavBase64: btoa('fakewav'),
              briefJson: '{"campaign":"TAMPERED"}',
              policyJson: '{}',
              validatorsToml: 'x = 1',
            },
          }
          await fetch('/api/v4/agent-pay/procure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(p2),
          })
          const fail2 = await fetch('/api/v4/agent-pay/procure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Payment-Proof': proof('bb'.repeat(32)) },
            body: JSON.stringify(p2),
          })

          const p3 = {
            ...base,
            stemId: 'Private Strings Offer',
            idempotencyKey: 'e2e-private-1',
            amountUnits: '30000000',
            privateOffer: true,
          }
          const esc3 = await fetch('/api/v4/agent-pay/procure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(p3),
          })
          const review = await fetch('/api/v4/agent-pay/procure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...base, stemId: listing.title, payee: listing.grant.payee, amountUnits: listing.grant.minPrice,
              idempotencyKey: 'e2e-review-catalog', rightsEscalation: true,
            }),
          })

          await new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('stemproof-standing')
            open.onsuccess = () => {
              const idb = open.result
              const tx = idb.transaction('agentSessions', 'readwrite')
              tx.objectStore('agentSessions').put({
                sessionId: delegateId,
                networkId,
                smartAccount,
                delegateId,
                delegatePubkey: '22'.repeat(32),
                maxPerOrder: '100000000',
                remainingCap: '150000000',
                requiredRightsMask: 1,
                expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                active: true,
                createdAt: new Date().toISOString(),
              })
              tx.oncomplete = () => { idb.close(); resolve() }
              tx.onerror = () => reject(tx.error)
            }
            open.onerror = () => reject(open.error)
          })

          return {
            ch1Status: ch1.status,
            ch1Protocol: ch1.headers.get('X-Payment-Protocol'),
            ok1Status: ok1.status,
            fail2Status: fail2.status,
            esc3Status: esc3.status,
            esc3Body: await esc3.json(),
            reviewStatus: review.status,
            title: listing.title as string,
          }
        },
        {
          smartAccount,
          delegateId,
          asset,
          payee,
          epoch: ARRANGEMENT_V4_PQ.epoch,
          networkId: ARRANGEMENT_V4_PQ.networkId,
        },
      )

      expect(results.ch1Status).toBe(402)
      expect(results.ch1Protocol).toBe('x402-stellar/1')
      expect(results.ok1Status).toBe(200)
      expect(results.fail2Status).toBe(422)
      expect(results.esc3Status).toBe(409)
      expect(results.esc3Body.code).toBe('HUMAN_APPROVAL_REQUIRED')
      expect(results.esc3Body.zeroSpend).toBe(true)
      expect(results.reviewStatus).toBe(409)

      await page.reload()
      await page.getByRole('button', { name: /Agent budget|Agent active/ }).click()

      // Dynamic USDC symbol rendered (not hardcoded XLM!)
      await expect(page.getByTestId('agent-remaining-budget')).toContainText('8 USDC', { timeout: 10_000 })
      await expect(page.getByText('Approved Kick Loop')).toBeVisible()
      await expect(page.getByText('Tampered Bass Stem')).toBeVisible()
      await expect(page.getByText('Private Strings Offer')).toBeVisible()

      const approvedRow = page.locator('.sv-audit-row', { hasText: 'Approved Kick Loop' })
      await page.setViewportSize({ width: 320, height: 800 })
      const inspect = approvedRow.getByRole('button', { name: 'Inspect findings' })
      await inspect.click()
      const approved = page.getByRole('dialog', { name: /Approved recording/ })
      await expect(approved.getByText('Pass · Exit 0')).toBeVisible()
      await expect(approved.getByText('PCM_MATCH')).toBeVisible()
      await expect(approved.getByRole('button', { name: 'Request replacement' })).toHaveCount(0)
      expect(await approved.locator('.sv-mono-wrap').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await page.keyboard.press('Escape')
      await expect(approved).toBeHidden()

      // Capture rendered UI review screenshots (320, 390, 768, 1440 px; light & dark).
      mkdirSync('.local/ui-review', { recursive: true })
      const supervisorSection = page.locator('section.supervisor')
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((t) => {
          document.documentElement.classList.toggle('dark', t === 'dark')
        }, theme)
        for (const width of [1440, 768, 390, 320]) {
          await page.setViewportSize({ width, height: 900 })
          await expect(supervisorSection).toBeVisible()
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
          expect(overflow, `horizontal overflow at ${width}px ${theme}`).toBe(false)
          await supervisorSection.screenshot({ path: `.local/ui-review/supervisor-x402-${width}-${theme}.png` })
        }
      }
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
      await page.setViewportSize({ width: 1280, height: 900 })

      // Server-side pause and resume kill switch.
      await page.getByRole('button', { name: 'Pause agent' }).click()
      await expect(page.getByText('Paused', { exact: true })).toBeVisible()
      const pausedRows = await sql<{ paused_at: Date | null }[]>`select paused_at from smart_account_delegates where id = ${delegateId}`
      expect(pausedRows[0]?.paused_at).not.toBeNull()
      await page.getByRole('button', { name: 'Resume agent' }).click()
      await expect(page.getByText('Armed', { exact: true })).toBeVisible()

      // Quarantine detail drawer + Request replacement preserves spent budget (remains 8 USDC, never refunded to 10!).
      const tamperedRow = page.locator('.sv-audit-row', { hasText: 'Tampered Bass Stem' })
      await tamperedRow.getByRole('button', { name: 'Inspect findings' }).click()
      const dialog = page.getByRole('dialog', { name: /Quarantine detail/i })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText('PCM_MISMATCH')).toBeVisible()
      await expect(dialog.getByText(/Fail · Exit 1/)).toBeVisible()
      const dialogOverflow = await dialog.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
      expect(dialogOverflow, 'quarantine dialog horizontal overflow').toBe(false)
      await dialog.screenshot({ path: '.local/ui-review/quarantine-dialog-light.png' })
      await dialog.getByRole('button', { name: 'Request replacement' }).click()
      await expect(dialog).toBeHidden()
      await expect(page.locator('.sv-status')).toContainText(/No message was sent to the musician/i)
      await expect(page.getByText(/Manual follow-up required/i)).toBeVisible()
      await page.getByRole('button', { name: 'Refresh agent budget' }).click()
      await expect(page.getByTestId('agent-remaining-budget')).toContainText('8 USDC')

      // Human approval escalation modal + Review and sign manually navigates to #campaigns with procurement context.
      const privateRow = page.locator('.sv-audit-row', { hasText: 'Private Strings Offer' })
      await privateRow.getByRole('button', { name: 'Review escalation' }).click()
      const escalationDialog = page.getByRole('dialog', { name: /Human approval required/i })
      await expect(escalationDialog).toBeVisible()
      await expect(escalationDialog.getByText('Zero spend executed')).toBeVisible()
      await expect(escalationDialog.getByText('Private negotiated offer', { exact: true })).toBeVisible()
      await escalationDialog.getByRole('button', { name: 'Review and sign manually' }).click()
      await expect(page).toHaveURL(/#campaigns\?.*procurement=/)
      await expect(page.getByText('Manual review required')).toBeVisible()
      await expect(page.getByText('Private Strings Offer')).toBeVisible()
      await expect(page.getByText('Zero spend executed')).toBeVisible()
      await page.getByRole('link', { name: 'Open Studio to sign manually' }).click()
      await expect(page).toHaveURL(/#studio\?procurement=/)
      const request = page.getByRole('dialog', { name: 'Review Supervisor request' })
      await expect(request.getByText('Private Strings Offer')).toBeVisible()
      await expect(request.getByText('3 USDC', { exact: true })).toBeVisible()
      await expect(request.getByText(/recordings or terms are unavailable/)).toBeVisible()
      await expect(request.getByRole('button', { name: 'Add to mix' })).toHaveCount(0)
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 850 })
        expect(await request.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await request.screenshot({ path: `.local/ui-review/manual-${width}.png` })
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      await request.getByRole('link', { name: 'Return to Supervisor' }).click()
      await page.getByRole('button', { name: /Agent budget|Agent active/ }).click()
      const catalogRow = page.locator('.sv-audit-row', { hasText: results.title })
      await catalogRow.getByRole('button', { name: 'Review escalation' }).click()
      await escalationDialog.getByRole('button', { name: 'Review and sign manually' }).click()
      await page.getByRole('link', { name: 'Open Studio to sign manually' }).click()
      await page.reload()
      await expect(request.locator('.ar-record')).toHaveCount(1)
      await expect(request.locator('.ar-record')).toContainText(results.title)
      await page.setViewportSize({ width: 320, height: 850 })
      await request.getByRole('button', { name: 'Add to mix' }).click()
      await expect(request.getByRole('button', { name: 'Review license' })).toBeVisible()
      expect(await request.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await request.screenshot({ path: '.local/ui-review/manual-catalog-320.png' })
      await request.getByRole('button', { name: 'Review license' }).click()
      await expect(page.getByText('Campaign brief', { exact: true })).toBeVisible()
      await expect(page.locator('.license-sheet .cp-id-strip')).toContainText(results.title)
    } finally {
      await db.close()
    }
  })

  test('surfaces unpaid 402 checkouts in Library and Supervisor and unlocks retry on cancel', async ({ page }) => {
    test.setTimeout(60_000)
    const { db, app, sql } = await studioCatalog()
    await runAdditiveMigrations(sql, { target: 'testnet' })
    await sql.unsafe(`
      create table if not exists receipt_jobs (
        profile text, hash text, state text not null, created bigint not null, due bigint not null,
        attempts int not null default 0, ledger int, reason text, lease uuid, expires bigint,
        capture text, bundle text, completed bigint, primary key(profile, hash)
      )
    `)
    const { createV4SaCatalog } = await import('../../apps/workspace-service/src/catalogV4Sa')
    const catalog = createV4SaCatalog()
    const offerings = catalog.offerings()
    const first = offerings[0]!

    const ownerWallet = Keypair.random().publicKey()
    const ownerToken = randomBytes(32).toString('hex')
    await sql`insert into studio_workspaces(wallet) values (${ownerWallet}) on conflict do nothing`
    await sql`insert into studio_sessions values (${createHash('sha256').update(ownerToken).digest('hex')}, ${ownerWallet}, now() + interval '1 hour')`

    const smartAccount = StrKey.encodeContract(createHash('sha256').update('sa-unpaid-e2e').digest())
    const delegateId = randomUUID()
    const future = new Date(Date.now() + 86_400_000).toISOString()

    await sql`
      insert into campaign_smart_accounts (
        contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
        asset, budget_cap, max_per_order, expires_at, status
      ) values (
        ${smartAccount}, ${ARRANGEMENT_V4_PQ.networkId}, ${ownerWallet}, ${'bb'.repeat(32)}, 'cred-unpaid',
        ${'04' + '22'.repeat(64)}, ${first.grant.asset}, '150000000', '100000000', ${future}, 'active'
      )
    `
    await sql`
      insert into smart_account_delegates (
        id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
        required_rights_mask, human_approval_required_for_private, expires_at
      ) values (
        ${delegateId}, ${smartAccount}, ${'33'.repeat(32)}, 'supervisor_agent',
        '100000000', '150000000', 1, true, ${future}
      )
    `

    app.route(
      '/api/v4/agent-pay',
      agentPayRoutes(sql, {
        scope: {
          origin: 'http://localhost',
          networkId: ARRANGEMENT_V4_PQ.networkId,
          epoch: ARRANGEMENT_V4_PQ.epoch,
        },
        checkoutContract: ARRANGEMENT_V4_PQ.checkout,
        nativeSac: ARRANGEMENT_V4_PQ.nativeSac,
        v4SaCatalog: catalog,
        v4SaEpoch: ARRANGEMENT_V4_PQ.epoch,
      }),
    )

    try {
      await workspaceHost(page, app)
      await page.route('**/api/v4/agent-pay/**', async (route) => {
        const req = route.request()
        const headers = { ...req.headers(), authorization: `Bearer ${ownerToken}` }
        const response = await app.request(req.url(), {
          method: req.method(),
          headers,
          body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null,
        })
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        })
      })
      await page.route('**/api/v3/supervisor/capabilities', async (route) => {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            enabled: true,
            guest: 'e2e-guest',
            agentX402: true,
            protocol: 'x402-stellar/1',
            limits: { daily: 50, guest: 5, wallet: 15, concurrent: 3, timeout: 45000 },
            actions: ['search', 'preview', 'agent'],
          }),
        })
      })

      await page.goto('http://localhost/#supervisor')
      await page.getByRole('button', { name: /Agent budget|Agent active/ }).click()
      await expect(page.getByText('No delegate')).toBeVisible()
      // Create the challenged row via the real /procure route and verify 409 PENDING_CHECKOUT on retry.
      const baseReq = {
        smartAccount,
        delegateId,
        stemId: first.title,
        asset: first.grant.asset,
        amountUnits: first.grant.minPrice,
        payee: first.grant.payee,
        requiredRightsMask: first.grant.allowedFlags & 1023,
        orderDigest: '55'.repeat(32),
        items: [{ source: first.grant.source, payee: first.grant.payee, price: first.grant.minPrice }],
      }
      const chRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...baseReq, idempotencyKey: 'unpaid-1' }),
      })
      expect(chRes.status).toBe(402)
      const chBody = (await chRes.json()) as { procurementId: string }

      const blockedRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...baseReq, idempotencyKey: 'unpaid-2' }),
      })
      expect(blockedRes.status).toBe(409)
      expect(await blockedRes.json()).toMatchObject({
        code: 'PENDING_CHECKOUT',
        procurementId: chBody.procurementId,
      })

      await page.evaluate(
        ({ delegateId, smartAccount, networkId }) => {
          return new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('stemproof-standing')
            open.onsuccess = () => {
              const idb = open.result
              const tx = idb.transaction('agentSessions', 'readwrite')
              tx.objectStore('agentSessions').put({
                sessionId: delegateId,
                networkId,
                smartAccount,
                delegateId,
                delegatePubkey: '33'.repeat(32),
                maxPerOrder: '100000000',
                remainingCap: '150000000',
                requiredRightsMask: 1,
                expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
                active: true,
                createdAt: new Date().toISOString(),
              })
              tx.oncomplete = () => { idb.close(); resolve() }
              tx.onerror = () => reject(tx.error)
            }
            open.onerror = () => reject(open.error)
          })
        },
        { delegateId, smartAccount, networkId: ARRANGEMENT_V4_PQ.networkId },
      )

      const libBefore = await (await app.request('/api/v4/agent-pay/library', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })).json() as { stems: unknown[]; pendingCheckouts: Array<{ procurementId: string }> }
      expect(libBefore.stems).toEqual([])
      expect(libBefore.pendingCheckouts.map((c) => c.procurementId)).toEqual([chBody.procurementId])

      await page.reload()
      await page.getByRole('button', { name: /Agent budget|Agent active/ }).click()
      await expect(page.getByText(first.title)).toBeVisible({ timeout: 10_000 })
      const cancelBtn = page.getByRole('button', { name: 'Cancel checkout' })
      await expect(cancelBtn).toBeVisible()

      mkdirSync('.local/ui-review', { recursive: true })
      const supervisorSection = page.locator('section.supervisor')
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((t) => {
          document.documentElement.classList.toggle('dark', t === 'dark')
        }, theme)
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: 900 })
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
          expect(overflow, `unpaid checkout supervisor overflow at ${width}px ${theme}`).toBe(false)
          await supervisorSection.screenshot({ path: `.local/ui-review/unpaid-supervisor-${width}-${theme}.png` })
        }
      }

      await cancelBtn.click()
      await expect(page.getByText(/Recordings are unlocked for retry/i)).toBeVisible()

      // Verify DB row is refused with null tx_hash, Library clears it, and retry immediately returns 402
      const [row] = await sql<{ state: string; tx_hash: string | null }[]>`
        select state, tx_hash from agent_procurements where procurement_id = ${chBody.procurementId}
      `
      expect(row).toEqual({ state: 'refused', tx_hash: null })
      const libAfter = await (await app.request('/api/v4/agent-pay/library', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })).json() as { stems: unknown[]; pendingCheckouts: unknown[] }
      expect(libAfter.pendingCheckouts).toEqual([])

      const retryRes = await app.request('/api/v4/agent-pay/procure', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...baseReq, idempotencyKey: 'unpaid-2' }),
      })
      expect(retryRes.status).toBe(402)
    } finally {
      await db.close()
    }
  })
})
