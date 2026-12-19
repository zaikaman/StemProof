import { synthesizePreviewWav } from '../../apps/workspace-service/src/previewAudio'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { Buffer } from 'buffer'
import { Keypair, StrKey } from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { TESTNET } from '../../packages/stellar/src/deployment'
import { generateCanonicalMonoWav } from '../setup/audio-fixtures'
import { test, expect } from './offline'

const STUDIO_DIST = resolve('dist/product/studio')

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.toml': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

interface StoredCatalogStem {
  id: string
  seeded: boolean
  frames: number
  title: string
  artistName: string
  agreement: string
  grantSignature: string
  grant: Record<string, unknown>
  wavBytes: Buffer
}

let wasmInitialized = false
function ensureWasm() {
  if (!wasmInitialized) {
    wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
    wasmInitialized = true
  }
}

function createInitialCatalog(): StoredCatalogStem[] {
  ensureWasm()
  const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as Array<{
    title: string
    artistName: string
    agreement: string
    grantSignature: string
    grant: { slot: number; validFrom: string; validUntil: string } & Record<string, unknown>
  }>
  const rows: StoredCatalogStem[] = seeds.map((seed, index) => {
    const wavName = ['drums', 'bass', 'keys'][seed.grant.slot]!
    const wavBytes = readFileSync(`fixtures/audio/${wavName}.wav`)
    const { frames } = JSON.parse(wasm.importMono(wavBytes)) as { frames: number }
    return {
      ...seed,
      id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      seeded: true,
      frames,
      wavBytes,
    }
  })

  // Sign an alternate Keys stem with a real Ed25519 keypair and distinct source for non-destructive swap tests.
  const altKeysWav = Buffer.from(generateCanonicalMonoWav(2, 330, 0.4))
  const { frames: altFrames, digest: altDigest } = JSON.parse(wasm.importMono(altKeysWav)) as {
    frames: number
    digest: string
  }
  const altSigner = Keypair.random()
  const altPayee = altSigner.publicKey()
  const altMusician = Buffer.from(StrKey.decodeEd25519PublicKey(altPayee)).toString('hex')
  const altAgreement = 'Controlled alternate keys stem for non-destructive slot replacement.'
  const altGrant = {
    networkId: TESTNET.networkId,
    checkout: TESTNET.checkout,
    nativeSac: TESTNET.nativeSac,
    slot: 2,
    musician: altMusician,
    payee: altPayee,
    source: altDigest,
    minPrice: '50000000',
    allowedFlags: 127,
    useCode: 1,
    validFrom: seeds[2]!.grant.validFrom,
    validUntil: seeds[2]!.grant.validUntil,
    agreementDigest: Buffer.from(wasm.agreementDigest(altAgreement)).toString('hex'),
  }
  const altGrantDigest = Buffer.from(wasm.standingGrantDigest(Buffer.from(JSON.stringify(altGrant)))).toString('hex')
  const altGrantSignature = Buffer.from(
    altSigner.signMessage(Buffer.from('StemProof: publish stem\n' + altGrantDigest, 'utf8')),
  ).toString('hex')

  rows.push({
    id: '00000000-0000-4000-8000-000000000099',
    seeded: false,
    frames: altFrames,
    title: 'Bright Synth',
    artistName: 'Nadia',
    agreement: altAgreement,
    grantSignature: altGrantSignature,
    grant: altGrant,
    wavBytes: altKeysWav,
  })
  return rows
}

async function mountOfflineStudioHost(
  page: import('@playwright/test').Page,
  stems: StoredCatalogStem[],
) {
  ensureWasm()
  await page.route('http://localhost/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const pathname = url.pathname

    if (pathname === '/api/v2/capabilities') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          network: 'testnet',
          profile: TESTNET.epoch,
          checkout: TESTNET.checkout,
          deploymentWasmHash: TESTNET.deploymentWasmHash,
          firstLedger: TESTNET.firstLedger,
        }),
      })
    }

    if (pathname === '/api/v2/stems' && req.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(stems.map(({ wavBytes: _wav, ...meta }) => meta)),
      })
    }

    if (pathname === '/api/v2/stems' && req.method() === 'POST') {
      const raw = req.postDataBuffer()
      const contentType = req.headers()['content-type'] ?? ''
      if (!raw || !contentType.includes('multipart/form-data')) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"Invalid form"}' })
      }
      const form = await new Response(new Uint8Array(raw), { headers: { 'content-type': contentType } }).formData()
      const metaRaw = String(form.get('metadata') ?? '')
      const audioFile = form.get('audio')
      if (!(audioFile instanceof File)) {
        return route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"Missing WAV"}' })
      }
      const wavBytes = Buffer.from(await audioFile.arrayBuffer())
      const parsed = JSON.parse(metaRaw) as {
        title: string
        artistName: string
        agreement: string
        grantSignature: string
        grant: Record<string, unknown> & { source: string; agreementDigest: string }
      }
      wasm.strictJson(Buffer.from(JSON.stringify(parsed.grant)))
      const { frames, digest } = JSON.parse(wasm.importMono(wavBytes)) as { frames: number; digest: string }
      const agDigest = Buffer.from(wasm.agreementDigest(parsed.agreement)).toString('hex')
      const validGrant = wasm.verifyStandingGrant(
        Buffer.from(JSON.stringify(parsed.grant)),
        Buffer.from(parsed.grantSignature, 'hex'),
      )
      if (digest !== parsed.grant.source || agDigest !== parsed.grant.agreementDigest || !validGrant) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: '{"error":"Invalid standing grant"}',
        })
      }
      const id = randomUUID()
      stems.push({
        id,
        seeded: false,
        frames,
        title: parsed.title,
        artistName: parsed.artistName,
        agreement: parsed.agreement,
        grantSignature: parsed.grantSignature,
        grant: parsed.grant,
        wavBytes,
      })
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id }),
      })
    }

    const audioMatch = /^\/api\/v2\/stems\/([^/]+)\/preview$/.exec(pathname)
    if (audioMatch) {
      const id = decodeURIComponent(audioMatch[1]!)
      const match = stems.find((s) => s.id === id)
      if (!match) return route.fulfill({ status: 404, body: 'Not found' })
      return route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        body: Buffer.from(synthesizePreviewWav(match.wavBytes)),
      })
    }

    if (pathname.startsWith('/api/v2/orders')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    }

    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const abs = resolve(STUDIO_DIST, rel)
    if (!abs.startsWith(STUDIO_DIST) || !existsSync(abs) || !statSync(abs).isFile()) {
      return route.fulfill({ status: 404, body: 'Not found' })
    }
    const ext = extname(abs).toLowerCase()
    const body = readFileSync(abs)
    return route.fulfill({
      status: 200,
      contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
      headers: { 'ETag': '"' + createHash('sha256').update(body).digest('hex').slice(0, 16) + '"' },
      body,
    })
  })
}

async function publishSelfStem(
  page: import('@playwright/test').Page,
  slot: number,
  title: string,
  freqHz: number,
  expectedWallet?: string,
) {
  const wav = Buffer.from(generateCanonicalMonoWav(2, freqHz, 0.45))
  await page.getByLabel('Choose WAV').setInputFiles({
    name: `${title.toLowerCase().replace(/\s+/g, '-')}.wav`,
    mimeType: 'audio/wav',
    buffer: wav,
  })
  await expect(page.getByText(/Original PCM preserved/)).toBeVisible()
  await page.getByLabel('Instrument').selectOption(String(slot))
  await page.getByLabel('Title', { exact: true }).fill(title)
  await page.getByLabel('Artist', { exact: true }).fill('Judge Producer')
  await page.getByRole('button', { name: 'Set license terms' }).click()
  await page.getByRole('button', { name: 'Review listing' }).click()
  if (expectedWallet) {
    await page.getByRole('button', { name: 'Wallet details' }).click()
    await expect(page.locator('.sg-account-bar code')).toHaveText(expectedWallet)
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'Publish & Sign' }).click()
  await expect(page.getByRole('heading', { name: `${title} published` })).toBeVisible()
}

test('1-click Testnet Session Wallet, self-owned stem publish, and non-destructive slot swap', async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  const stems = createInitialCatalog()
  await mountOfflineStudioHost(page, stems)

  // Activate 1-click Testnet Session Wallet from the topbar.
  await page.goto('http://localhost/#studio')
  await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
  const details = page.getByRole('button', { name: 'Wallet details' })
  await details.click()
  const accountCode = page.locator('.sg-account-bar code')
  await expect(accountCode).toBeVisible()
  const sessionAccount = (await accountCode.textContent())!.trim()
  expect(sessionAccount).toMatch(/^G[A-Z2-7]{55}$/)

  await page.keyboard.press('Escape')
  await expect(details).toBeFocused()

  // Navigate to Publish and publish a canonical self-owned drum stem.
  await page.goto('http://localhost/#publish')
  await publishSelfStem(page, 0, 'Judge Break', 180, sessionAccount)
  await page.getByRole('link', { name: 'Open in Studio' }).click()

  // Studio loads the self-owned Drum stem at 0 XLM alongside external Bass (3 XLM) and Keys (4 XLM).
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByRole('combobox', { name: 'Drums' })).toContainText('0 XLM (Your stem)')
  await expect(page.locator('.sg-dock')).toContainText('7 XLM')

  // Edit Bass volume and mute Drums before swapping Keys.
  const bassVol = page.getByLabel('Bass volume percent')
  for (let i = 0; i < 5; i++) await bassVol.press('ArrowLeft')
  await expect(bassVol).toHaveValue('95')
  await page.getByRole('button', { name: 'Mute drums' }).click()
  await expect(page.getByRole('button', { name: 'Unmute drums' })).toBeVisible()

  // Swap Keys stem to Bright Synth (Nadia · 5 XLM).
  await page.getByRole('combobox', { name: 'Keys' }).selectOption({ label: 'Bright Synth · Nadia · 5 XLM' })
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })

  // Untouched slots keep their edits!
  await expect(page.getByLabel('Bass volume percent')).toHaveValue('95')
  await expect(page.getByRole('button', { name: 'Unmute drums' })).toBeVisible()
  await expect(page.locator('.sg-dock')).toContainText('8 XLM')

  // Unmute Drums so permission/mute checks are clean, then open Review license.
  await page.getByRole('button', { name: 'Unmute drums' }).click()
  await page.getByRole('button', { name: 'Review license' }).click()
  await expect(page.getByLabel('Client', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('Campaign', { exact: true })).toHaveValue('')
  await page.getByLabel('Client', { exact: true }).fill('Northstar')
  await page.getByLabel('Campaign', { exact: true }).fill('Night session')
  await expect(page.locator('.sg-checkout')).toContainText('0 XLM (Your stem)')
  await expect(page.locator('.sg-checkout')).toContainText('Self-owned stem is included at 0 XLM with zero self-transfer.')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pay 2 musicians on Stellar Testnet' })).toBeEnabled()

  // The selected title stays the same when the wallet disconnects, but the displayed price changes.
  await page.getByRole('button', { name: 'Back to mix' }).click()
  const drums = page.getByRole('combobox', { name: 'Drums' })
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await expect(drums.locator('option:checked')).not.toContainText('Your stem')
  if (await drums.locator('selectedcontent').count()) {
    await expect(drums.locator('selectedcontent')).toHaveText(await drums.locator('option:checked').innerText())
  }
})

test('rejects checkout when all three stems belong to the paying wallet', async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  const stems = createInitialCatalog()
  await mountOfflineStudioHost(page, stems)

  await page.goto('http://localhost/#publish')
  await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()

  await publishSelfStem(page, 0, 'Self Drums', 170)
  await page.getByRole('button', { name: 'Publish another stem' }).click()
  await publishSelfStem(page, 1, 'Self Bass', 210)
  await page.getByRole('button', { name: 'Publish another stem' }).click()
  await publishSelfStem(page, 2, 'Self Keys', 310)
  await page.getByRole('link', { name: 'Open in Studio' }).click()

  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await page.getByRole('combobox', { name: 'Drums' }).selectOption({ label: 'Self Drums · Judge Producer · 0 XLM (Your stem)' })
  await page.getByRole('combobox', { name: 'Bass' }).selectOption({ label: 'Self Bass · Judge Producer · 0 XLM (Your stem)' })

  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByRole('alert')).toContainText(
    'Include at least one external paid stem. All three stems cannot belong to the paying wallet.',
  )
  await page.getByRole('button', { name: 'Review license' }).click()
  await expect(page.getByRole('button', { name: 'Pay musicians on Stellar Testnet' })).toBeDisabled()
})

test('mobile 390px viewport fits Testnet wallet bar and Studio controls without horizontal overflow', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const stems = createInitialCatalog()
  await mountOfflineStudioHost(page, stems)

  await page.goto('http://localhost/#studio')
  await expect(page.getByText('Audition Preview')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Testnet wallet' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
  await page.getByRole('button', { name: 'Wallet details' }).click()
  await expect(page.locator('.sg-account-bar code')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
