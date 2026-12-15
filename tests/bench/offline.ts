import { chromium, expect } from '@playwright/test'
import { cpus, totalmem, tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const dir = mkdtempSync(join(tmpdir(), 'stemproof-bench-'))
const browser = await chromium.launch()
const cdp = await browser.newBrowserCDPSession()
const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
const requests: string[] = []
await context.route(/^https?:/, (route) => {
  requests.push(route.request().resourceType())
  return route.abort()
})
const page = await context.newPage()
const input = async (id: string, path: string) => page.getByTestId(id).setInputFiles(path)
const status = async (slot: string, text: string) =>
  expect(page.getByTestId('status-' + slot)).toContainText(text, { timeout: 15000 })
const timed = async (fn: () => Promise<void>) => {
  const start = performance.now()
  await fn()
  return Math.round(performance.now() - start)
}
async function peak() {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
  const ids = processInfo.filter((p) => p.type === 'renderer').map((p) => p.id)
  if (!ids.length) throw Error('Renderer not found')
  const sum = execFileSync(
    'pwsh',
    [
      '-NoProfile',
      '-Command',
      '(Get-Process -Id ' + ids.join(',') + ' | Measure-Object PeakWorkingSet64 -Sum).Sum',
    ],
    { encoding: 'utf8' },
  )
  const mib = Number(sum) / 2 ** 20
  if (!Number.isFinite(mib) || mib <= 0) throw Error('Peak unavailable')
  return Math.round(mib * 10) / 10
}
async function trust() {
  await input('brief', 'fixtures/briefs/a.json')
  await input('policy', 'fixtures/trust/policy.json')
  await input('validators', 'fixtures/trust/validators.toml')
}
try {
  const cold = await timed(async () => {
    await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
    await page.getByTestId('wav-a').waitFor({ state: 'attached' })
  })
  await trust()
  const single = () =>
    timed(async () => {
      await input('wav-a', 'fixtures/masters/a.wav')
      await status('a', 'Pass')
    })
  const first = await single()
  const warm = []
  for (let i = 0; i < 5; i++) warm.push(await single())
  const regularPeak = await peak()
  await input('wav-b', 'fixtures/masters/b.wav')
  await status('b', 'Fail')
  const compare = []
  for (const id of ['b', 'a', 'b', 'a'])
    compare.push(
      await timed(async () => {
        await input('brief', 'fixtures/briefs/' + id + '.json')
        await status('a', id === 'a' ? 'Pass' : 'Fail')
        await status('b', id === 'b' ? 'Pass' : 'Fail')
      }),
    )
  const comparisonPeak = await peak()
  const reset = page.getByRole('button', { name: 'Reset' })
  await reset.click()
  const max = Buffer.alloc(40 << 20)
  const wav = readFileSync('fixtures/masters/a.wav')
  wav.copy(max)
  max.writeUInt32LE(max.length - 8, 4)
  max.write('JUNK', wav.length)
  max.writeUInt32LE(max.length - wav.length - 8, wav.length + 4)
  const file = join(dir, 'maximum.wav')
  writeFileSync(file, max)
  await trust()
  const maximum = await timed(async () => {
    await input('wav-a', file)
    await status('a', 'Pass')
    await input('wav-b', file)
    await status('b', 'Pass')
  })
  const maxPeak = await peak()
  const cancel = await timed(async () => {
    await input('wav-a', file)
    await reset.click()
    await expect(page.getByTestId('status-a')).toHaveCount(0)
    await expect(page.getByTestId('status-b')).toHaveCount(0)
  })
  await expect.poll(() => page.workers().length).toBe(0)
  await page.goto(pathToFileURL('dist/studio-offline.html').href)
  for (const [label, file] of [
    ['Production WAV', 'masters/a.wav'],
    ['Client brief', 'briefs/a.json'],
    ['Trust policy', 'trust/policy.json'],
    ['Validators', 'trust/validators.toml'],
  ] as const)
    await page.getByLabel(label).setInputFiles('fixtures/' + file)
  await page.getByRole('button', { name: 'Verify original' }).click()
  const slider = page.getByLabel('Move selection')
  await slider.waitFor()
  const seconds = await page.getByLabel('Start (seconds)').elementHandle()
  const edits = []
  for (let n = 1; n <= 5; n++) {
    const ms = await slider.evaluate(async (node, { n, seconds }) => {
      const start = performance.now()
      const range = node as HTMLInputElement
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, String(n * 4800))
      range.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (range.valueAsNumber !== n * 4800 || (seconds as HTMLInputElement).valueAsNumber !== n / 10)
        throw Error('Edit not visible')
      return Math.round(performance.now() - start)
    }, { n, seconds })
    edits.push(ms)
  }
  expect(requests).toEqual([])
  const report = {
    cpu: cpus()[0]?.model,
    ramGiB: Math.round(totalmem() / 2 ** 30),
    browser: browser.version(),
    cold,
    first,
    warm,
    compare,
    maximum,
    cancel,
    edits,
    regularPeak,
    comparisonPeak,
    maxPeak,
  }
  console.log(report)
  writeFileSync('dist/benchmark.json', JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  rmSync(dir, { force: true, recursive: true })
}
