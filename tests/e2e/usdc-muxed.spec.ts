import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { expect, test } from './offline'
import {
  Keypair,
  StrKey,
  TESTNET_USDC,
  TESTNET_XLM,
  assetGrantDigest,
  encodeTreasury,
} from '../../packages/stellar/src/index.ts'
import { CATALOG as ARRANGEMENT_ASSETS, HISTORICAL_ARRANGEMENT_ASSETS } from '../../packages/stellar/src/deployment.ts'
import { agreementDigest, importRecording, initSync, verifyPublicSettlement } from '../../generated/stemproof.js'
import { catalog } from '../../apps/workspace-service/src/catalog.ts'
import { mountCatalog } from '../../apps/workspace-service/src/workspace.ts'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

const WAV_PATH = 'fixtures/audio/drums.wav'
initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

function hex(bytes: Uint8Array) {
  return Buffer.from(bytes).toString('hex')
}

test.describe('USDC settlement and CAP-84 W-address end-to-end', () => {
  test('publishes USDC pricing details with W-address treasury preview and surfaces unfunded G warning', async ({ page }) => {
    await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#publish')
    await page.getByLabel('Choose recording').setInputFiles(WAV_PATH)
    await expect(page.getByRole('region', { name: 'Mastering deck' })).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Continue to details' }).click()

    await page.getByLabel('Artist').fill('Label Treasury')
    await page.getByRole('group', { name: 'Settlement asset' }).getByRole('button', { name: 'USDC' }).click()
    await expect(page.getByText(/USDC payouts cannot auto-create unfunded classic G-accounts/i)).toBeVisible()
    await page.getByLabel(/Price in Testnet USDC/).fill('2.5')
    await page.getByRole('button', { name: '+90d' }).click()

    await page.getByRole('checkbox', { name: /CAP-84 W-address/i }).check()
    const wAddress = encodeTreasury(ARRANGEMENT_ASSETS.checkout, '70001')
    await page.getByLabel(/Treasury contract/).fill(wAddress)
    await expect(page.getByLabel(/Routing ID/)).toHaveValue('70001')
    await expect(page.getByLabel('Resolved W-address')).toBeVisible()
    await page.getByRole('button', { name: 'Continue to rights & terms' }).click()
    await expect(page.getByText('Allowed edits').first()).toBeVisible()
  })

  test('lists v4 USDC + W-address stem across Marketplace and Dashboard, separates currencies and exports USDC CSV', async ({ page }) => {
    test.setTimeout(60_000)
    const { db, app, sql, storage } = await studioCatalog()
    const assetsApp = catalog(sql, storage, 'http://localhost', ARRANGEMENT_ASSETS)
    mountCatalog(app, '/api/v4/assets/', assetsApp, ARRANGEMENT_ASSETS)

    try {
      // Confirm /api/v3/capabilities exposes both XLM and USDC SACs.
      const capsRes = await app.fetch(new Request('http://localhost/api/v3/capabilities'))
      expect(capsRes.status).toBe(200)
      const caps = (await capsRes.json()) as { allowedAssets: { symbol: string; contractId: string }[] }
      expect(caps.allowedAssets.map((a) => a.contractId)).toEqual([
        TESTNET_XLM.contractId,
        TESTNET_USDC.contractId,
      ])

      // Sign and publish a real USDC + CAP-84 W-address recording to /api/v3/stems.
      const wav = readFileSync(WAV_PATH)
      const { digest: source } = JSON.parse(importRecording(wav))
      const owner = Keypair.random()
      const payeeMuxId = '70001'
      const payee = encodeTreasury(ARRANGEMENT_ASSETS.checkout, payeeMuxId)
      const agreement = 'USDC treasury license terms for E2E verification.'
      const now = Math.floor(Date.now() / 1000)
      const grant = {
        networkId: ARRANGEMENT_ASSETS.networkId,
        checkout: ARRANGEMENT_ASSETS.checkout,
        nativeSac: ARRANGEMENT_ASSETS.nativeSac,
        asset: TESTNET_USDC.contractId,
        source,
        musician: hex(owner.rawPublicKey()),
        payee,
        payeeMuxId,
        minPrice: '25000000',
        validFrom: String(now - 60),
        validUntil: String(now + 86400 * 90),
        useCode: 1 as const,
        allowedFlags: 127,
        agreementDigest: hex(agreementDigest(agreement)),
      }
      const grantDigestHex = hex(assetGrantDigest(grant))
      const sep53Digest = createHash('sha256')
        .update('Stellar Signed Message:\nStemProof: publish stem\n' + grantDigestHex)
        .digest()
      const grantSignature = hex(owner.sign(sep53Digest))
      const form = new FormData()
      form.set(
        'metadata',
        JSON.stringify({
          title: 'Treasury Drums USDC',
          artistName: 'Label Vault',
          genre: 'House',
          bpm: 120,
          musicalKey: 'C major',
          grant,
          grantSignature,
          agreement,
        }),
      )
      form.set('audio', new Blob([wav], { type: 'audio/wav' }), 'treasury-drums.wav')
      const postRes = await app.fetch(new Request('http://localhost/api/v3/stems', { method: 'POST', body: form }))
      expect(postRes.status).toBe(201)
      const { id: stemId } = (await postRes.json()) as { id: string }

      // Insert a settled USDC sale for this stem so Dashboard shows separated totals and routing ID.
      const txHash = createHash('sha256').update(randomBytes(32)).digest('hex')
      const orderId = createHash('sha256').update(randomBytes(32)).digest('hex')
      const buyer = Keypair.random().publicKey()
      const payouts = [
        { slot: 0, stemId, payee, priceStroops: '25000000', payeeMuxId, asset: TESTNET_USDC.contractId },
      ]
      await sql`
        insert into license_orders(
          order_id, payer_wallet, order_digest, tx_hash, ledger, stem_ids, total_stroops,
          campaign_label, item_payouts, network_id, deployment_epoch, checkout_contract,
          settlement_asset, settlement_mode, verification_provenance, outer_tx_hash
        ) values (
          ${orderId}, ${buyer}, ${orderId}, ${txHash}, ${6447218}, ${[stemId]}::uuid[], ${'25000000'},
          '', ${JSON.stringify(payouts)}::text::jsonb, ${ARRANGEMENT_ASSETS.networkId},
          ${ARRANGEMENT_ASSETS.epoch}, ${ARRANGEMENT_ASSETS.checkout}, ${TESTNET_USDC.contractId},
          'plaintext', 'archive_verified', ${txHash}
        )
      `

      await workspaceHost(page, app)

      // 1. Filter USDC in Marketplace and verify card badge + W-routing ID + price.
      await page.goto('http://localhost/#marketplace')
      await expect(page.getByText('84 stems matching')).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: /Filters/ }).click()
      await page.getByLabel('Currency').selectOption('USDC')
      await expect(page.locator('.mp-card')).toHaveCount(8)
      const card = page.locator('.mp-card').filter({ hasText: 'Treasury Drums USDC' })
      await expect(card).toContainText('Treasury Drums USDC')
      await expect(card).toContainText('2.5 USDC')
      await expect(card).toContainText('W-routing 70001')

      // 2. Add USDC stem via the "Add to Studio" dialog (verifies 2.5 USDC label), then add an XLM stem and confirm mixed-currency block.
      await card.getByRole('button', { name: 'Add to Studio' }).click()
      const addDialog = page.getByRole('dialog', { name: 'Add to Studio' })
      await expect(addDialog).toContainText('2.5 USDC')
      await addDialog.getByRole('button', { name: 'Add to mix' }).first().click()
      await expect(page.getByText('1 recording · 1 clip').first()).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: /Review licenses/ })).toContainText('2.5\u00a0USDC')
      await page.getByRole('button', { name: /Review licenses/ }).click()
      const licensePayouts = page.locator('.license-payouts')
      await licensePayouts.getByText('License terms', { exact: true }).press('Enter')
      await expect(licensePayouts).toContainText('Routing ID 70001')
      await expect(licensePayouts).toContainText('transaction fees remain in XLM')
      const walletButton = licensePayouts.getByRole('button', { name: 'Treasury Drums USDC payout wallet' })
      await walletButton.press('Enter')
      await expect(page.getByRole('dialog').locator('code')).toHaveText(/^[CW][A-Z2-7]+$/)
      await page.keyboard.press('Escape')
      await expect(walletButton).toBeFocused()
      await page.getByRole('button', { name: 'Back to mix' }).click()
      await page.getByRole('button', { name: /Browse recordings/ }).click()
      const browseDialog = page.getByRole('dialog', { name: 'Browse recordings' })
      const xlmCandidate = browseDialog
        .locator('.ar-record')
        .filter({ hasText: 'XLM' })
        .filter({ has: page.getByRole('button', { name: 'Add to mix', exact: true }) })
        .first()
      const xlmTitle = (await xlmCandidate.locator('.ar-track strong').first().textContent())?.trim()
      expect(xlmTitle).toBeTruthy()
      await xlmCandidate.getByRole('button', { name: 'Add to mix', exact: true }).click()
      await expect(
        browseDialog
          .locator('.ar-record')
          .filter({ hasText: 'XLM' })
          .filter({ has: page.getByText(xlmTitle!, { exact: true }) })
          .getByRole('button', { name: 'In mix', exact: true }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(browseDialog).toContainText('2 of 16 recordings · Mixed currencies', { timeout: 15_000 })
      await browseDialog.getByRole('button', { name: 'Back to mix' }).click()
      await expect(page.getByRole('button', { name: /Review licenses/ })).toContainText('Mixed currencies', { timeout: 15_000 })
      await page.getByRole('button', { name: /Review licenses/ }).click()
      await expect(page.getByRole('alert')).toContainText(/Mixed currencies/i)

      // 3. Open Musician Dashboard for owner and verify XLM vs USDC split + routing ID + USDC CSV.
      await page.goto('http://localhost/#dashboard?wallet=' + StrKey.encodeEd25519PublicKey(owner.rawPublicKey()))
      await expect(page.locator('.md-totals')).toContainText('0 XLM', { timeout: 15_000 })
      await expect(page.locator('.md-totals')).toContainText('2.5 USDC')
      await expect(page.locator('.md-listings')).toContainText('Treasury Drums USDC')
      await expect(page.getByText(/W-routing 70001/)).toBeVisible()

      await page.getByRole('button', { name: 'Payouts', exact: true }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Testnet USDC' })).toContainText('2.5 Testnet USDC')
      await expect(page.getByText('ID 70001')).toBeVisible()
      const csvWait = page.waitForEvent('download')
      await page.getByRole('button', { name: /Export USDC CSV/ }).click()
      const csvFile = await csvWait
      expect(csvFile.suggestedFilename()).toBe('testnet-payouts-usdc.csv')
      const csvText = readFileSync(await csvFile.path(), 'utf8')
      expect(csvText).toContain('USDC')
      expect(csvText).toContain('70001')
      expect(csvText).toContain(txHash)
    } finally {
      await db.close()
    }
  })

  test('verifies captured Testnet USDC proof via WASM and rejects missing USDC allowlist or tampered mux ID', () => {
    const order = JSON.parse(readFileSync('fixtures/receipts/usdc/order.json', 'utf8'))
    const policy = JSON.parse(readFileSync('fixtures/receipts/usdc/policy.json', 'utf8'))
    const proof = new Uint8Array(readFileSync('fixtures/receipts/usdc/proof.json'))
    const validators = new Uint8Array(readFileSync('fixtures/trust/validators.toml'))
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))

    const ok = JSON.parse(
      verifyPublicSettlement(
        enc(order.purchase),
        HISTORICAL_ARRANGEMENT_ASSETS.epoch,
        order.txHash,
        proof,
        enc(policy),
        validators,
        true,
      ),
    ) as { ledger: number; txHash: string; orderDigest: string }
    expect(ok.ledger).toBe(6447218)
    expect(ok.txHash).toBe(order.txHash)
    expect(ok.orderDigest).toBe(order.digest)

    const tampered = structuredClone(order.purchase)
    tampered.items[0].payeeMuxId = '0'
    expect(() =>
      verifyPublicSettlement(enc(tampered), HISTORICAL_ARRANGEMENT_ASSETS.epoch, order.txHash, proof, enc(policy), validators, true),
    ).toThrow()

    const noUsdcPolicy = { ...policy, allowedAssets: [TESTNET_XLM.contractId] }
    expect(() =>
      verifyPublicSettlement(enc(order.purchase), HISTORICAL_ARRANGEMENT_ASSETS.epoch, order.txHash, proof, enc(noUsdcPolicy), validators, true),
    ).toThrow()
  })

  test('Best sellers separates XLM and USDC meter scales and hides listings pagination', async ({ page }, info) => {
    test.setTimeout(60_000)
    const { db, app, sql } = await studioCatalog()
    const wav = readFileSync(WAV_PATH)
    const { digest: source } = JSON.parse(importRecording(wav))
    const owner = Keypair.random()
    const ownerWallet = StrKey.encodeEd25519PublicKey(owner.rawPublicKey())
    const buyer = Keypair.random().publicKey()
    const now = Math.floor(Date.now() / 1000)

    async function publishStem(title: string, price: string, asset: string, index: number, muxId?: string) {
      const agreement = `Best seller test terms ${index} for ${title}`
      const payee = muxId ? encodeTreasury(ARRANGEMENT_ASSETS.checkout, muxId) : ownerWallet
      const grant = {
        networkId: ARRANGEMENT_ASSETS.networkId,
        checkout: ARRANGEMENT_ASSETS.checkout,
        nativeSac: ARRANGEMENT_ASSETS.nativeSac,
        asset,
        source,
        musician: hex(owner.rawPublicKey()),
        payee,
        ...(muxId ? { payeeMuxId: muxId } : {}),
        minPrice: price,
        validFrom: String(now - 60),
        validUntil: String(now + 86400 * (30 + index)),
        useCode: 1 as const,
        allowedFlags: 127,
        agreementDigest: hex(agreementDigest(agreement)),
      }
      const grantDigestHex = hex(assetGrantDigest(grant))
      const sep53Digest = createHash('sha256')
        .update('Stellar Signed Message:\nStemProof: publish stem\n' + grantDigestHex)
        .digest()
      const grantSignature = hex(owner.sign(sep53Digest))
      const form = new FormData()
      form.set(
        'metadata',
        JSON.stringify({ title, artistName: 'Dual Label', genre: 'House', bpm: 120, musicalKey: 'C major', grant, grantSignature, agreement }),
      )
      form.set('audio', new Blob([wav], { type: 'audio/wav' }), `stem-${index}.wav`)
      const postRes = await app.fetch(new Request('http://localhost/api/v3/stems', { method: 'POST', body: form }))
      expect(postRes.status).toBe(201)
      const { id } = (await postRes.json()) as { id: string }
      return { id, payee }
    }

    async function recordSale(stemId: string, payee: string, priceStroops: string, asset: string, ledger: number, muxId?: string) {
      const txHash = createHash('sha256').update(randomBytes(32)).digest('hex')
      const orderId = createHash('sha256').update(randomBytes(32)).digest('hex')
      const payouts = [{ slot: 0, stemId, payee, priceStroops, ...(muxId ? { payeeMuxId: muxId } : {}), asset }]
      await sql`
        insert into license_orders(
          order_id, payer_wallet, order_digest, tx_hash, ledger, stem_ids, total_stroops,
          campaign_label, item_payouts, network_id, deployment_epoch, checkout_contract,
          settlement_asset, settlement_mode, verification_provenance, outer_tx_hash
        ) values (
          ${orderId}, ${buyer}, ${orderId}, ${txHash}, ${ledger}, ${[stemId]}::uuid[], ${priceStroops},
          '', ${JSON.stringify(payouts)}::text::jsonb, ${ARRANGEMENT_ASSETS.networkId},
          ${ARRANGEMENT_ASSETS.epoch}, ${ARRANGEMENT_ASSETS.checkout}, ${asset},
          'plaintext', 'archive_verified', ${txHash}
        )
      `
    }

    try {
      const xlmTop = await publishStem('Five XLM Drums', '50000000', TESTNET_XLM.contractId, 1)
      const xlmSecond = await publishStem('Half XLM Hat', '25000000', TESTNET_XLM.contractId, 2)
      const usdcTop = await publishStem('Vault USDC Keys', '25000000', TESTNET_USDC.contractId, 3, '70021')
      const usdcSecond = await publishStem('Vault USDC Bass', '10000000', TESTNET_USDC.contractId, 4, '70022')
      // Publish extra listings so total exceeds the 10-row Listings pagination threshold.
      for (let i = 5; i <= 12; i++) {
        await publishStem(`Catalog Take ${i}`, '10000000', TESTNET_XLM.contractId, i)
      }

      await recordSale(xlmTop.id, xlmTop.payee, '50000000', TESTNET_XLM.contractId, 6447401)
      await recordSale(xlmSecond.id, xlmSecond.payee, '25000000', TESTNET_XLM.contractId, 6447402)
      await recordSale(usdcTop.id, usdcTop.payee, '25000000', TESTNET_USDC.contractId, 6447403, '70021')
      await recordSale(usdcSecond.id, usdcSecond.payee, '10000000', TESTNET_USDC.contractId, 6447404, '70022')

      await workspaceHost(page, app)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('http://localhost/#dashboard?wallet=' + ownerWallet)

      await expect(page.getByRole('navigation', { name: 'Listings pagination' })).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: 'Best sellers', exact: true }).click()

      await expect(page.getByRole('navigation', { name: 'Listings pagination' })).toHaveCount(0)
      await expect(page.getByText('XLM and USDC earnings are ranked and scaled separately.')).toBeVisible()

      const xlmTable = page.getByRole('table', { name: 'Best sellers in XLM' })
      const usdcTable = page.getByRole('table', { name: 'Best sellers in USDC' })
      await expect(xlmTable).toContainText('5 XLM')
      await expect(xlmTable).toContainText('2.5 XLM')
      await expect(usdcTable).toContainText('2.5 USDC')
      await expect(usdcTable).toContainText('1 USDC')

      const xlmTopMeter = xlmTable.getByLabel('Five XLM Drums XLM earnings relative to the top XLM seller')
      const xlmSecondMeter = xlmTable.getByLabel('Half XLM Hat XLM earnings relative to the top XLM seller')
      const usdcTopMeter = usdcTable.getByLabel('Vault USDC Keys USDC earnings relative to the top USDC seller')
      const usdcSecondMeter = usdcTable.getByLabel('Vault USDC Bass USDC earnings relative to the top USDC seller')
      await expect(xlmTopMeter).toHaveAttribute('value', '100')
      await expect(xlmTopMeter).toHaveAttribute('max', '100')
      await expect(xlmSecondMeter).toHaveAttribute('value', '50')
      await expect(usdcTopMeter).toHaveAttribute('value', '100')
      await expect(usdcTopMeter).toHaveAttribute('max', '100')
      await expect(usdcSecondMeter).toHaveAttribute('value', '40')

      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((next) => {
          localStorage.setItem('stemproof-theme', next)
          document.documentElement.classList.toggle('dark', next === 'dark')
          document.documentElement.style.colorScheme = next
        }, theme)
        for (const width of [1440, 390, 320]) {
          await page.setViewportSize({ width, height: 900 })
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
          await page.screenshot({
            path: info.outputPath(`best-sellers-${theme}-${width}.png`),
            fullPage: true,
          })
        }
      }
    } finally {
      await db.close()
    }
  })
})
