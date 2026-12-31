import { readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import { test, expect } from './offline'

test('redacted Studio export proves a certified Testnet payment in the offline verifier', async ({
  page: studio,
}, info) => {
  test.setTimeout(210_000)
  let page = studio
  const file = (path: string) => readFileSync(path)
  const receipt = file('fixtures/orbit/compliance/winter.stpf')
  const input = JSON.parse(file('circuits/private-terms/plonk/test-input.json').toString())
  const output = await build({
    root: resolve('apps/studio'),
    resolve: { dedupe: ['react', 'react-dom'] },
    logLevel: 'error',
    base: './',
    build: {
      write: false,
      assetsInlineLimit: 0,
      rolldownOptions: { input: resolve('tests/setup/zkExport.tsx'), preserveEntrySignatures: 'strict' },
    },
  })
  const assets = [output].flat().flatMap((o) => ('output' in o ? o.output : []))
  const entry = assets.find((f) => f.type === 'chunk' && f.isEntry)!
  const styles = assets
    .filter((f) => f.fileName.endsWith('.css'))
    .map((f) => '<link rel="stylesheet" href="/' + f.fileName + '">')
    .join('')
  const csp = file('apps/studio/public/_headers').toString().match(/Content-Security-Policy: (.+)/)![1]!
  await page.route('http://localhost/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(1)
    if (!path)
      return route.fulfill({
        headers: { 'content-security-policy': csp },
        contentType: 'text/html',
        body:
          '<!doctype html>' + styles + '<div id="root"></div><script type="module" src="/start.js"></script>',
      })
    if (path === 'start.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body:
          'import {mount} from "/' +
          entry.fileName +
          '";const load=async name=>new Uint8Array(await (await fetch(name)).arrayBuffer());mount(await load("/engine"),await load("/receipt"),await (await fetch("/terms")).json())',
      })
    if (path === 'receipt') return route.fulfill({ body: receipt })
    if (path === 'engine') return route.fulfill({ body: file('generated/stemproof_bg.wasm') })
    if (path === 'terms') return route.fulfill({ json: input })
    const asset = assets.find((f) => f.fileName === path)
    if (!asset) return route.fulfill({ status: 404 })
    return route.fulfill({
      body: asset.type === 'chunk' ? asset.code : Buffer.from(asset.source),
      contentType:
        extname(path) === '.js'
          ? 'text/javascript'
          : extname(path) === '.css'
            ? 'text/css'
            : 'application/octet-stream',
    })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  async function inspect(selector: string, name: string) {
    const panel = page.locator(selector)
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 920 })
      for (const mode of ['dark', 'light']) {
        await page
          .locator('html')
          .evaluate((root, dark) => root.classList.toggle('dark', dark), mode === 'dark')
        await expect.poll(() => panel.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1)
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width)
        await panel.screenshot({ path: info.outputPath(name + '-' + width + '-' + mode + '.png') })
      }
    }
  }
  await page.goto('http://localhost/')
  const trigger = button('Redacted compliance export')
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('What stays hidden')).toBeVisible()
  await button('Regenerate proof').click()
  await button('Cancel').click()
  await expect(page.getByText('Proof regeneration cancelled. Existing receipt is unchanged.')).toBeVisible()
  await button('Regenerate proof').click()
  await expect(page.getByText(/Fresh proof verified/)).toBeVisible({ timeout: 90_000 })
  await inspect('.action-dialog', 'export')
  const download = page.waitForEvent('download')
  await button('Download redacted .stpf').click()
  const path = await (await download).path()
  const exported = file(path)
  expect(exported.subarray(0, 452).equals(receipt.subarray(0, 452))).toBe(true)
  expect(exported.subarray(452, 1220).equals(receipt.subarray(452, 1220))).toBe(false)
  expect(exported.subarray(1220).equals(receipt.subarray(1220))).toBe(true)
  for (const privateValue of [input.price, input.blind, input.salt, 'Testnet listening session'])
    expect(exported.includes(privateValue)).toBe(false)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  input.floor = String(BigInt(input.price) + 1n)
  await page.reload()
  await trigger.click()
  await button('Regenerate proof').click()
  await expect(page.getByRole('alert')).toContainText('failed the signed terms', { timeout: 60_000 })
  // Review the exported file in a separate tab with no access to Studio's state.
  page = await studio.context().newPage()
  await page.goto(pathToFileURL(resolve('dist/verifier.html')).href)
  await page.getByText('Check private campaign compliance', { exact: true }).click()
  const panel = page.locator('.zk-review')
  const bundle = panel.getByLabel(/Redacted file/)
  const brief = panel.getByLabel(/Independent brief/)
  await bundle.setInputFiles({
    name: 'redacted.stpf',
    mimeType: 'application/octet-stream',
    buffer: exported,
  })
  await brief.setInputFiles({
    name: 'wrong.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('0'.repeat(64)),
  })
  await expect(panel).toContainText('ZK_INPUT_MISMATCH')
  await brief.setInputFiles('fixtures/orbit/compliance/winter.txt')
  await expect(panel).toContainText('ZK_PROOF_MATCH')
  await expect(panel).toContainText('Redacted')
  await expect(panel).not.toContainText(input.price)
  await inspect('.zk-review', 'verification')
  const pdf = page.waitForEvent('download')
  await button('Download compliance PDF').click()
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = getDocument({ data: new Uint8Array(file(await (await pdf).path())) })
  try {
    const content = await (await (await doc.promise).getPage(1)).getTextContent()
    const text = content.items.map((i) => ('str' in i ? i.str : '')).join(' ')
    expect(text).toContain('ZK_PROOF_MATCH')
    expect(text).toContain('Redacted')
    expect(text).not.toContain(input.price)
  } finally {
    await doc.destroy()
  }
  for (const [offset, reason] of [
    [1219, 'ZK_PROOF_INVALID'],
    [4, 'ZK_VK_UNTRUSTED'],
    [100, 'ZK_INPUT_MISMATCH'],
  ] as const) {
    const bad = Buffer.from(exported)
    bad[offset] = bad[offset]! ^ 1
    await bundle.setInputFiles({ name: 'changed.stpf', mimeType: 'application/octet-stream', buffer: bad })
    await expect(panel).toContainText(reason)
    await expect(panel).not.toContainText('ZK_PROOF_MATCH')
  }
  await bundle.setInputFiles('fixtures/orbit/compliance/spring.stpf')
  await expect(panel).toContainText('ZK_INPUT_MISMATCH')
  await brief.setInputFiles('fixtures/orbit/compliance/spring.txt')
  await expect(panel).toContainText('ZK_PROOF_MATCH')
  await expect(panel).toContainText('Permitted uses and edits')
  await expect(panel).toContainText('6536690')
  await expect(panel).not.toContainText(/Northstar|Summer Launch|Authorized for|12300000/)
  await button('Clear files').click()
  await expect(panel.getByRole('status')).toHaveCount(0)
})
