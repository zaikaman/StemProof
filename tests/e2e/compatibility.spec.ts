import { synthesizePreviewWav } from '../../apps/workspace-service/src/previewAudio'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { Buffer } from 'buffer'
import * as wasm from '@stemproof/generated/stemproof.js'
import { TESTNET } from '../../packages/stellar/src/deployment'
import { CANONICAL_SAMPLE_RATE, encodePcmWav } from '../setup/audio-fixtures'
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
  grant: Record<string, unknown> & { slot: number; payee: string; source: string; agreementDigest: string }
  wavBytes: Buffer
}

let wasmInitialized = false
function ensureWasm() {
  if (!wasmInitialized) {
    wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
    wasmInitialized = true
  }
}

function generateRhythmicAMinorWav(durationSeconds = 4, bpm = 120): Uint8Array {
  const frames = Math.round(durationSeconds * CANONICAL_SAMPLE_RATE)
  const samples = new Int16Array(frames)
  const beatSamples = Math.round((60 / bpm) * CANONICAL_SAMPLE_RATE)
  const decayFrames = Math.round(CANONICAL_SAMPLE_RATE * 0.16)
  const freqs = [220, 261.63, 329.63] // A minor triad: A3, C4, E4
  for (let i = 0; i < frames; i++) {
    const pos = i % beatSamples
    const env = pos < decayFrames ? Math.exp((-5.5 * pos) / decayFrames) : 0.12
    let chord = 0
    for (const f of freqs) {
      chord += Math.sin((2 * Math.PI * i * f) / CANONICAL_SAMPLE_RATE)
    }
    samples[i] = Math.max(-32768, Math.min(32767, Math.round((chord / freqs.length) * env * 24_000)))
  }
  return encodePcmWav(samples, CANONICAL_SAMPLE_RATE, 1)
}

function createInitialCatalog(): StoredCatalogStem[] {
  ensureWasm()
  const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as Array<{
    title: string
    artistName: string
    genre: string
    bpm: number
    musicalKey: string
    energy: number
    tags: string[]
    agreement: string
    grantSignature: string
    grant: Record<string, unknown> & { slot: number; payee: string; source: string; agreementDigest: string }
  }>
  return seeds.map((seed, index) => {
    const wavName = ['drums', 'bass', 'keys'][seed.grant.slot]!
    const wavBytes = readFileSync(`fixtures/audio/${wavName}.wav`)
    const { frames } = JSON.parse(wasm.importMono(wavBytes)) as { frames: number }
    return {
      ...seed,
      id: `00000000-0000-4000-8000-00000000000${index + 1}`,
      seeded: true,
      active: true,
      frames,
      durationSeconds: Number((frames / 48000).toFixed(2)),
      wavBytes,
    }
  })
}

async function mountCompatibilityHost(
  page: import('@playwright/test').Page,
  stems: StoredCatalogStem[],
  onPublished?: (meta: Record<string, unknown>) => void,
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
          maxDurationSeconds: 120,
          catalogReady: true,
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
      const parsed = JSON.parse(metaRaw) as Record<string, unknown> & {
        title: string
        artistName: string
        genre?: string
        bpm?: number | null
        musicalKey?: string | null
        energy?: number | null
        tags?: string[]
        agreement: string
        grantSignature: string
        grant: Record<string, unknown> & { slot: number; payee: string; source: string; agreementDigest: string }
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
      onPublished?.(parsed)
      const id = randomUUID()
      stems.push({
        id,
        seeded: false,
        active: true,
        frames,
        durationSeconds: Number((frames / 48000).toFixed(2)),
        title: parsed.title,
        artistName: parsed.artistName,
        genre: parsed.genre ?? 'Electronic',
        bpm: parsed.bpm ?? null,
        musicalKey: parsed.musicalKey ?? null,
        energy: parsed.energy ?? null,
        tags: parsed.tags ?? [],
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
      headers: { ETag: '"' + createHash('sha256').update(body).digest('hex').slice(0, 16) + '"' },
      body,
    })
  })
}

test('Publish local audio analysis pre-fills BPM and key and submits confirmed compatibility metadata', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  const stems = createInitialCatalog()
  let capturedMeta: Record<string, unknown> | null = null
  await mountCompatibilityHost(page, stems, (meta) => {
    capturedMeta = meta
  })

  await page.goto('http://localhost/#publish')
  await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()

  const wav = Buffer.from(generateRhythmicAMinorWav(4, 120))
  await page.getByLabel('Choose WAV').setInputFiles({
    name: 'minor-groove.wav',
    mimeType: 'audio/wav',
    buffer: wav,
  })

  await page.locator('summary').filter({ hasText: 'Audio analysis' }).click()
  await expect(page.getByRole('region', { name: 'Local audio analysis' })).toBeVisible()
  await page.locator('summary').filter({ hasText: 'Tempo, key and tags' }).click()
  const detectedBpm = Number(await page.getByLabel('BPM').inputValue())
  expect(detectedBpm).toBeGreaterThanOrEqual(118)
  expect(detectedBpm).toBeLessThanOrEqual(122)
  await expect(page.getByLabel('Musical key')).toHaveValue('A minor')

  await page.getByLabel('Genre').selectOption('House')
  await page.getByLabel('BPM').fill('122')
  await page.getByLabel('Tags').fill('analog, punchy')
  await page.getByLabel('Artist', { exact: true }).fill('Judge Producer')

  await page.getByRole('button', { name: 'Set license terms' }).click()
  await page.getByRole('button', { name: 'Review listing' }).click()
  await page.getByRole('button', { name: 'Publish & Sign' }).click()
  await expect(page.getByRole('heading', { name: 'minor-groove published' })).toBeVisible()

  expect(capturedMeta).not.toBeNull()
  expect(capturedMeta!.genre).toBe('House')
  expect(capturedMeta!.bpm).toBe(122)
  expect(capturedMeta!.musicalKey).toBe('A minor')
  expect(capturedMeta!.tags).toEqual(['analog', 'punchy'])
  expect(typeof capturedMeta!.energy).toBe('number')
  expect(capturedMeta!.energy as number).toBeGreaterThan(0)
  expect(capturedMeta!.energy as number).toBeLessThanOrEqual(1)
})

test('connected mixer follows the theme and keeps the last track clear of checkout', async ({ page }, info) => {
  test.setTimeout(60_000)
  await mountCompatibilityHost(page, createInitialCatalog())
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('http://localhost/#studio')
  await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Wallet details' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled()
  for (const [width, height] of [[1522, 729], [1440, 900], [1024, 768], [375, 812], [320, 740]] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    for (const theme of ['light', 'dark']) {
      if (await page.locator('html.dark').count() !== Number(theme === 'dark')) {
        await page.getByRole('button', { name: 'Toggle color theme' }).click()
      }
      const label = 'connected-' + width + '-' + theme
      await page.screenshot({ path: info.outputPath(label + '.png'), fullPage: true })
      const layout = await page.evaluate(() => {
        const tracks = Array.from(document.querySelectorAll('.mix-track'))
        const last = tracks.at(-1)!.getBoundingClientRect()
        const dock = document.querySelector('.sg-dock')!.getBoundingClientRect()
        const bar = getComputedStyle(document.querySelector('.mix-deck')!)
        function luminance(color: string) {
          const [r, g, b] = color.match(/\d+/g)!.map(value => {
            const channel = Number(value) / 255
            return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
          })
          return r! * 0.2126 + g! * 0.7152 + b! * 0.0722
        }
        const paper = luminance(bar.backgroundColor)
        const text = luminance(bar.color)
        return {
          light: paper > 0.5,
          contrast: (Math.max(text, paper) + 0.05) / (Math.min(text, paper) + 0.05),
          gap: dock.top - last.bottom,
          overflow: document.documentElement.scrollWidth - innerWidth,
        }
      })
      expect.soft(layout.gap, label).toBeGreaterThanOrEqual(10)
      expect.soft(layout.overflow, label).toBeLessThanOrEqual(0)
      expect.soft(layout.light, label).toBe(theme === 'light')
      expect.soft(layout.contrast, label).toBeGreaterThanOrEqual(4.5)
      if (width >= 1024) await expect.soft(page.getByRole('button', { name: 'Review license' }), label)
        .toBeInViewport({ ratio: 1, timeout: 500 })
    }
  }
})

test('Studio companion rail and 1-click conflict swap resolve gain conflict while preserving untouched tracks', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  const stems = createInitialCatalog()
  await mountCompatibilityHost(page, stems)

  await page.goto('http://localhost/#studio')
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })

  const compatRail = page.getByRole('region', { name: 'Compatible stems' })
  await expect(compatRail).toBeVisible()
  await expect(compatRail).toContainText('% match')
  const matches = compatRail.getByRole('button')
  await matches.press('Enter')
  const inspector = page.getByRole('dialog')
  await expect(inspector.getByRole('tabpanel')).toContainText('% match')
  await inspector.getByRole('tab', { selected: true }).press('Home')
  await expect(inspector.getByRole('tab', { name: /Drums/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(matches).toBeFocused()

  // Edit Drums (mute) and Keys (volume 95%) before triggering a Bass gain conflict.
  await page.getByRole('button', { name: 'Mute drums' }).click()
  await expect(page.getByRole('button', { name: 'Unmute drums' })).toBeVisible()
  const keysVol = page.getByLabel('Keys volume percent')
  for (let i = 0; i < 5; i++) await keysVol.press('ArrowLeft')
  await expect(keysVol).toHaveValue('95')

  // Switch Bass to Locked Gain and raise Bass volume to 105%.
  await page.getByRole('combobox', { name: 'Bass' }).selectOption({ label: 'Locked Gain · Devon · 3 XLM' })
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  const bassVol = page.getByLabel('Bass volume percent')
  for (let i = 0; i < 5; i++) await bassVol.press('ArrowRight')
  await expect(bassVol).toHaveValue('105')

  // Conflict banner surfaces ranked legal replacement with 1-click Swap.
  const conflictAlert = page.getByRole('alert', { name: 'License permission conflict' })
  await expect(conflictAlert).toBeVisible()
  await expect(conflictAlert).toContainText('Devon · Locked Gain does not allow gain.')
  await expect(conflictAlert).toContainText('100% match')
  await conflictAlert.getByRole('button', { name: 'Swap to Warm Sub' }).click()

  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByRole('combobox', { name: 'Bass' })).toHaveValue('00000000-0000-4000-8000-000000000002')
  await expect(page.getByRole('alert')).toHaveCount(0)

  // Untouched slots keep their exact edits and compatible Bass gain carries cleanly.
  await expect(page.getByRole('button', { name: 'Unmute drums' })).toBeVisible()
  await expect(page.getByLabel('Keys volume percent')).toHaveValue('95')
  await expect(page.getByLabel('Bass volume percent')).toHaveValue('105')
})

test('Compatibility conflict banner, companion rail, and Publish analysis fit 390px mobile viewport', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  const stems = createInitialCatalog()
  await mountCompatibilityHost(page, stems)

  await page.goto('http://localhost/#studio')
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await page.getByRole('combobox', { name: 'Bass' }).selectOption({ label: 'Locked Gain · Devon · 3 XLM' })
  await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled({ timeout: 15_000 })
  await page.getByLabel('Bass volume percent').press('ArrowRight')
  await expect(page.getByRole('alert', { name: 'License permission conflict' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Compatible stems' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  await page.goto('http://localhost/#publish')
  await page.getByLabel('Choose WAV').setInputFiles({
    name: 'mobile-loop.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from(generateRhythmicAMinorWav(4, 120)),
  })
  await page.locator('summary').filter({ hasText: 'Audio analysis' }).click()
  await expect(page.getByRole('region', { name: 'Local audio analysis' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
