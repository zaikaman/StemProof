import { synthesizePreviewWav } from '../../apps/workspace-service/src/previewAudio'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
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
  active: boolean
  frames: number
  durationSeconds: number
  title: string
  artistName: string
  genre: string
  bpm: number | null
  musicalKey: string | null
  energy: number | null
  tags: string[]
  agreement: string
  grantSignature: string
  grant: {
    slot: number
    payee: string
    minPrice: string
    allowedFlags: number
    validFrom: string
    validUntil: string
  } & Record<string, unknown>
  wavBytes: Buffer
}

let wasmInitialized = false
function ensureWasm() {
  if (!wasmInitialized) {
    wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
    wasmInitialized = true
  }
}

function createInitialCatalog(alternateFlags = 127): StoredCatalogStem[] {
  ensureWasm()
  const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as Array<{
    title: string
    audio: string
    artistName: string
    genre: string
    bpm: number
    musicalKey: string
    energy: number
    tags: string[]
    agreement: string
    grantSignature: string
    grant: {
      slot: number
      payee: string
      minPrice: string
      allowedFlags: number
      validFrom: string
      validUntil: string
    } & Record<string, unknown>
  }>
  const rows: StoredCatalogStem[] = seeds.map((seed, index) => {
    const wavBytes = readFileSync('fixtures/' + seed.audio)
    const { frames } = JSON.parse(wasm.importMono(wavBytes)) as { frames: number }
    return {
      ...seed,
      id: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, '0')}`,
      seeded: true,
      active: true,
      frames,
      durationSeconds: Number((frames / 48000).toFixed(2)),
      wavBytes,
    }
  })

  const altKeysWav = Buffer.from(generateCanonicalMonoWav(2, 330, 0.4))
  const { frames: altFrames, digest: altDigest } = JSON.parse(wasm.importMono(altKeysWav)) as {
    frames: number
    digest: string
  }
  const altSigner = Keypair.random()
  const altPayee = altSigner.publicKey()
  const altMusician = Buffer.from(StrKey.decodeEd25519PublicKey(altPayee)).toString('hex')
  const altAgreement = 'Controlled alternate keys stem for marketplace discovery.'
  const altGrant = {
    networkId: TESTNET.networkId,
    checkout: TESTNET.checkout,
    nativeSac: TESTNET.nativeSac,
    slot: 2,
    musician: altMusician,
    payee: altPayee,
    source: altDigest,
    minPrice: '50000000',
    allowedFlags: alternateFlags,
    useCode: 1,
    validFrom: seeds[2]!.grant.validFrom,
    validUntil: seeds[2]!.grant.validUntil,
    agreementDigest: Buffer.from(wasm.agreementDigest(altAgreement)).toString('hex'),
  }
  const altGrantDigest = Buffer.from(
    wasm.standingGrantDigest(Buffer.from(JSON.stringify(altGrant))),
  ).toString('hex')
  const altGrantSignature = Buffer.from(
    altSigner.signMessage(Buffer.from('StemProof: publish stem\n' + altGrantDigest, 'utf8')),
  ).toString('hex')

  rows.push({
    id: '00000000-0000-4000-8000-000000000099',
    seeded: false,
    active: true,
    frames: altFrames,
    durationSeconds: Number((altFrames / 48000).toFixed(2)),
    title: 'Bright Synth',
    artistName: 'Nadia',
    genre: 'Electronic',
    bpm: 124,
    musicalKey: 'E minor',
    energy: 0.84,
    tags: ['synth', 'bright', 'lead'],
    agreement: altAgreement,
    grantSignature: altGrantSignature,
    grant: altGrant,
    wavBytes: altKeysWav,
  })
  return rows
}

function applyStemQuery(stems: StoredCatalogStem[], params: URLSearchParams) {
  const slotParam = params.get('slot')
  const genreParam = params.get('genre')?.toLowerCase()
  const bpmMinParam = params.get('bpmMin')
  const bpmMaxParam = params.get('bpmMax')
  const keyParam = params.get('key')?.toLowerCase()
  const priceMaxParam = params.get('priceMax')
  const flagsParam = params.get('flags')
  const payeeParam = params.get('payee')
  const qParam = params.get('q')?.toLowerCase()

  return stems
    .filter((s) => s.active)
    .filter((s) => (slotParam !== null ? s.grant.slot === Number(slotParam) : true))
    .filter((s) => (genreParam ? s.genre.toLowerCase() === genreParam : true))
    .filter((s) => (bpmMinParam !== null ? s.bpm !== null && s.bpm >= Number(bpmMinParam) : true))
    .filter((s) => (bpmMaxParam !== null ? s.bpm !== null && s.bpm <= Number(bpmMaxParam) : true))
    .filter((s) => (keyParam ? (s.musicalKey ?? '').toLowerCase() === keyParam : true))
    .filter((s) => (priceMaxParam !== null ? BigInt(s.grant.minPrice) <= BigInt(priceMaxParam) : true))
    .filter((s) =>
      flagsParam !== null ? (s.grant.allowedFlags & Number(flagsParam)) === Number(flagsParam) : true,
    )
    .filter((s) => (payeeParam ? s.grant.payee === payeeParam : true))
    .filter((s) => {
      if (!qParam) return true
      return [s.title, s.artistName, ...s.tags].join(' ').toLowerCase().includes(qParam)
    })
    .map(({ wavBytes: _wav, ...meta }) => meta)
}

async function mountMarketplaceHost(page: import('@playwright/test').Page, stems: StoredCatalogStem[]) {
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
          maxDurationSeconds: 120,
          catalogReady: true,
        }),
      })
    }

    if (pathname === '/api/v2/stems' && req.method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(applyStemQuery(stems, url.searchParams)),
      })
    }

    const musicianMatch = /^\/api\/v2\/musicians\/([^/]+)$/.exec(pathname)
    if (musicianMatch && req.method() === 'GET') {
      const targetWallet = decodeURIComponent(musicianMatch[1]!)
      const matching = stems.filter((s) => s.active && s.grant.payee === targetWallet)
      if (!matching.length) {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: '{"error":"Musician not found"}',
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          profile: {
            wallet: targetWallet,
            displayName: matching[0]!.artistName,
            bio: 'Analog sub-bass and hardware synthesis.',
            genres: Array.from(new Set(matching.map((s) => s.genre))),
            updatedAt: null,
          },
          stems: matching.map(({ wavBytes: _wav, ...meta }) => meta),
          stats: {
            activeCount: matching.length,
            totalSalesCount: 3,
          },
        }),
      })
    }

    const audioMatch = /^\/api\/v2\/stems\/([^/]+)\/preview$/.exec(pathname)
    if (audioMatch) {
      const id = decodeURIComponent(audioMatch[1]!)
      const match = stems.find((s) => s.id === id)
      if (!match) return route.fulfill({ status: 404, body: 'Not found' })
      expect(url.searchParams.get('source')).toBe(match.grant.source)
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
      headers: { ETag: '"' + createHash('sha256').update(body).digest('hex').slice(0, 16) + '"' },
      body,
    })
  })
}

test('Marketplace filters, inline preview, musician profile, persistent collections, and non-destructive Studio handoff', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  const stems = createInitialCatalog()
  await mountMarketplaceHost(page, stems)

  await page.goto('http://localhost/#marketplace')
  await expect(page.getByRole('heading', { name: 'Music marketplace' })).toBeVisible()

  // All 6 primary workspace destinations appear in navigation.
  const nav = page.getByRole('navigation', { name: 'Primary navigation' })
  for (const dest of ['Marketplace', 'Studio', 'Publish', 'Dashboard', 'Verify', 'Demo']) {
    await expect(nav.getByRole('link', { name: dest, exact: true })).toBeVisible()
  }

  // Filter Bass stems by BPM, key, max price, and Gain + Recut permissions.
  await page.getByRole('button', { name: 'Bass', exact: true }).click()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('Min BPM').fill('115')
  await page.getByLabel('Max BPM').fill('125')
  await page.getByLabel('Musical key').selectOption('A minor')
  await page.getByLabel('Max price (XLM)').fill('4')
  await page.getByLabel('Gain', { exact: true }).check()
  await page.getByLabel('Recut', { exact: true }).check()

  await expect(page.getByText('1 stem matching')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Warm Sub' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Locked Gain' })).toHaveCount(0)

  await page.getByLabel('Min BPM').press('Escape')
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeFocused()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByText('13 stems matching')).toBeVisible()

  // Inline preview playback on Warm Sub.
  const warmSubCard = page.locator('.mp-card').filter({ hasText: 'Warm Sub' })
  await warmSubCard.getByRole('button', { name: 'Play Warm Sub' }).click()
  await expect(warmSubCard.getByRole('button', { name: 'Pause Warm Sub' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await warmSubCard.getByRole('button', { name: 'Pause Warm Sub' }).click()
  await expect(warmSubCard.getByRole('button', { name: 'Play Warm Sub' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )

  const seek = warmSubCard.getByRole('slider', { name: 'Seek Warm Sub' })
  await seek.press('Home')
  await seek.press('ArrowRight')
  await expect(seek).toHaveValue('0.1')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await page.getByLabel('Sort stems').selectOption('title')
  const titles = await page.locator('.mp-card h3').allTextContents()
  expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
  await expect(seek).toHaveValue('0.1')

  // Open Musician Profile drawer and test inline playback inside it.
  await warmSubCard.getByRole('button', { name: 'James', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Analog sub-bass and hardware synthesis.')
  await expect(dialog).toContainText('3 verified sales')
  await dialog.getByRole('button', { name: 'Play Warm Sub' }).click()
  await expect(dialog.getByRole('button', { name: 'Pause Warm Sub' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toBeHidden()

  // Save to Favorites and a named collection, then reload to verify persistence.
  await warmSubCard.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(warmSubCard.getByRole('button', { name: 'Saved', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await warmSubCard.getByRole('button', { name: 'Collect', exact: true }).click()
  const collectDialog = page.getByRole('dialog')
  await collectDialog.getByLabel('New collection for Warm Sub').fill('Spring Campaign')
  await collectDialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(collectDialog.getByText('Spring Campaign (1)')).toBeVisible()
  await collectDialog.getByRole('button', { name: 'Close' }).click()

  await page.reload()
  await expect(page.getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Covers', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Favorites (1)' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Collections (1)' })).toBeVisible()
  await page.getByRole('tab', { name: 'Favorites (1)' }).click()
  await expect(page.getByRole('heading', { name: 'Warm Sub' })).toBeVisible()
  await page.getByRole('tab', { name: 'Collections (1)' }).click()
  await expect(page.getByRole('button', { name: 'Spring Campaign (1)' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Warm Sub' })).toBeVisible()
  await page.getByRole('tab', { name: 'All stems' }).click()

  // Open Studio, mute Drums, return to Marketplace, and click Add to Studio on Locked Gain (Bass).
  await nav.getByRole('link', { name: 'Studio', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Mute drums' }).click()
  await expect(page.getByRole('button', { name: 'Unmute drums' })).toBeVisible()

  await nav.getByRole('link', { name: 'Marketplace', exact: true }).click()
  await expect(page.getByRole('button', { name: 'In Studio', exact: true })).toHaveCount(3)
  const lockedCard = page.locator('.mp-card').filter({ hasText: 'Locked Gain' })
  await lockedCard.getByRole('button', { name: 'Add to Studio' }).click()

  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByRole('combobox', { name: 'Bass' })).toHaveValue('00000000-0000-4000-8000-000000000004')
  await expect(page.getByRole('button', { name: 'Unmute drums' })).toBeVisible()
})

test('Preview-only listings explain the missing permission in the catalog and artist profile', async ({ page }, info) => {
  // Sign the alternate recording without source handoff permission.
  await mountMarketplaceHost(page, createInitialCatalog(127 & ~2))
  await page.goto('http://localhost/#marketplace')
  const card = page.locator('.mp-card').filter({ hasText: 'Bright Synth' })
  const profile = page.getByRole('dialog')
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 830 })
    if (width === 390) await page.getByRole('button', { name: 'Toggle color theme' }).click()
    const artist = card.getByRole('button', { name: 'Nadia' })
    for (const region of [card, profile]) {
      if (region === profile) await artist.click()
      await expect(region.getByText('Preview only')).toHaveCount(1)
      await expect(region.getByRole('button', { name: 'Add to Studio' })).toHaveCount(0)
      const summary = region.locator('.mp-rights > summary')
      await summary.click()
      await expect(region.getByText(/Checkout requires permission/)).toBeVisible()
      await region.screenshot({ path: info.outputPath((region === profile ? 'artist-' : 'terms-') + width + '.png') })
      expect(await region.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      await summary.click()
    }
    await page.keyboard.press('Escape')
    await expect(artist).toBeFocused()
  }
})

test('Marketplace renders cleanly at 390px mobile viewport without horizontal overflow', async ({ page }) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const stems = createInitialCatalog()
  await mountMarketplaceHost(page, stems)

  await page.goto('http://localhost/#marketplace')
  await expect(page.getByRole('heading', { name: 'Music marketplace' })).toBeVisible()
  await expect(page.getByText('13 stems matching')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add to Studio' }).first()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: 'List', exact: true }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
