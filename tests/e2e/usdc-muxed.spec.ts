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
import { ARRANGEMENT_ASSETS, HISTORICAL_ARRANGEMENT_ASSETS } from '../../packages/stellar/src/deployment.ts'
import { agreementDigest, importRecording, initSync, verifyPublicSettlement } from '../../generated/stemproof.js'
import { catalog } from '../../apps/workspace-service/src/catalog.ts'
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
    app.all('/api/v4/assets/*', (c) => {
      const url = new URL(c.req.url)
      url.pathname = url.pathname.replace('/api/v4/assets/', '/api/v2/')
      return assetsApp.fetch(new Request(url, c.req.raw))
    })

    try {
      // Confirm /api/v4/assets/capabilities exposes both XLM and USDC SACs.
      const capsRes = await app.fetch(new Request('http://localhost/api/v4/assets/capabilities'))
      expect(capsRes.status).toBe(200)
      const caps = (await capsRes.json()) as { allowedAssets: { symbol: string; contractId: string }[] }
      expect(caps.allowedAssets.map((a) => a.contractId)).toEqual([
        TESTNET_XLM.contractId,
        TESTNET_USDC.contractId,
      ])

      // Sign and publish a real USDC + CAP-84 W-address recording to /api/v4/assets/stems.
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
      const postRes = await app.fetch(new Request('http://localhost/api/v4/assets/stems', { method: 'POST', body: form }))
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
      await expect(page.getByText('73 stems matching')).toBeVisible({ timeout: 15_000 })
      await page.getByRole('button', { name: /Filters/ }).click()
      await page.getByLabel('Currency').selectOption('USDC')
      await expect(page.locator('.mp-card')).toHaveCount(1)
      const card = page.locator('.mp-card').first()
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
      await page.getByRole('button', { name: /Browse recordings/ }).click()
      const browseDialog = page.getByRole('dialog', { name: 'Browse recordings' })
      await browseDialog.getByRole('button', { name: 'Add to mix' }).first().click()
      await expect(browseDialog.getByRole('button', { name: 'In mix', exact: true })).toHaveCount(1, { timeout: 15_000 })
      await expect(browseDialog).toContainText('2 of 16 recordings · Mixed currencies')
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
})
