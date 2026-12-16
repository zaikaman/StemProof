import { test, expect } from './offline'
import { paidStudio } from './studio-fixture'
import { execFileSync } from 'node:child_process'
import { initSync, monoWav } from '../../generated/stemproof.js'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const cli = resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof')

test('rapid timeline edits, native parity, saved position and teardown', async ({ page }, info) => {
  test.setTimeout(90000)
  await paidStudio(page)
  const field = (label: string) => page.getByLabel(label, { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(page.getByLabel('Mix length (seconds)')).toHaveValue('15')
  await page.getByText('Advanced timing and levels').click()
  await expect(page.getByRole('spinbutton', { name: 'Master frames' })).toHaveValue('720000')
  await expect(button('Play mix')).toBeEnabled()
  for (const width of [1280, 790, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('.mix-range [data-edge=in]').first().scrollIntoViewIfNeeded()
  const edge = await page.locator('.mix-range [data-edge=in]').first().boundingBox()
  if (!edge) throw Error('Missing trim handle')
  await page.mouse.move(edge.x + 3, edge.y + 12)
  await page.mouse.down()
  await page.mouse.move(edge.x + 55, edge.y + 12, { steps: 6 })
  await page.mouse.up()
  expect(Number(await field('Drums in').inputValue())).toBeGreaterThan(0)
  await button('Undo').click()
  await expect(field('Drums in')).toHaveValue('0')
  await button('Play mix').click()
  await expect.poll(async () => Number(await field('Seek mix').inputValue())).toBeGreaterThan(0)
  for (const [name, value] of [
    ['Drums out', '680000'],
    ['Drums start', '40000'],
    ['Bass in', '4800'],
    ['Keys gain Q16', '30000'],
  ] as const) {
    await field(name).fill(value)
    await field(name).blur()
  }
  await button('Mute bass').click()
  await button('Undo').click()
  await button('Redo').click()
  const recipe = Buffer.alloc(57)
  recipe[0] = 1
  recipe.writeUInt32BE(720000, 2)
  ;[
    [0, 680000, 40000, 65536, 0],
    [4800, 720000, 0, 65536, 1],
    [0, 720000, 0, 30000, 0],
  ].forEach((row, i) => {
    row.slice(0, 4).forEach((v, j) => recipe.writeUInt32BE(v, 6 + i * 17 + 4 * j))
    recipe[22 + i * 17] = row[4]!
  })
  const out = info.outputPath('native.wav')
  const { masterDigest } = JSON.parse(
    execFileSync(
      cli,
      [
        'render',
        recipe.toString('hex'),
        ...['drums', 'bass', 'keys'].map((n) => 'fixtures/audio/' + n + '.wav'),
        out,
      ],
      { encoding: 'utf8' },
    ),
  )
  expect(readFileSync(out).length).toBe(2880044)
  await expect(page.getByText(masterDigest, { exact: true })).toBeVisible()
  await button('Save arrangement').click()
  await expect(page.getByText('Arrangement saved')).toBeVisible()
  await button('Orders').click()
  await expect.poll(() => page.workers().length).toBe(0)
  await page.reload()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await button('Check trust files').click()
  await button('Open evidence').click()
  await button('Continue to studio').click()
  await page.getByText('Advanced timing and levels').click()
  await expect(field('Drums start')).toHaveValue('40000')
  await expect(page.getByText(masterDigest, { exact: true })).toBeVisible()
})

test('unsigned project sends exact native samples to Web Audio and closes the device', async ({
  page,
}, info) => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      // Observe the actual device buffer without substituting an audio node.
      Object.assign(window, { observedMix: this })
      start.apply(this, args)
    }
  })
  await page.goto(pathToFileURL(resolve('apps/studio/dist/index.html')).href)
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
  const frames = 4800
  const recipe = Buffer.alloc(57)
  recipe[0] = 1
  recipe.writeUInt32BE(frames, 2)
  const files: string[] = []
  for (const [i, part] of ['Drums', 'Bass', 'Keys'].entries()) {
    const pcm = Buffer.alloc(frames * 2)
    for (let j = 0; j < frames; j++) pcm.writeInt16LE(Math.round(1024 * Math.sin(((i + 1) * j) / 40)), j * 2)
    const file = info.outputPath(part + '.wav')
    writeFileSync(file, monoWav(pcm))
    files.push(file)
    recipe.writeUInt32BE(frames, 10 + 17 * i)
    recipe.writeUInt32BE(65536, 18 + 17 * i)
    await page.getByLabel(part + ' WAV').setInputFiles(file)
    await expect(page.getByText(/4,?800 frames/)).toHaveCount(i + 1)
  }
  const out = info.outputPath('reference.wav')
  execFileSync(cli, ['render', recipe.toString('hex'), ...files, out])
  await page.getByRole('button', { name: 'Play mix', exact: true }).click()
  const node = await page.waitForFunction(
    () => (window as Window & { observedMix?: AudioBufferSourceNode }).observedMix,
  )
  const played = await node.evaluate((source) => {
    const audio = source!.buffer!
    const bytes = new Uint8Array(audio.length * 4)
    const view = new DataView(bytes.buffer)
    for (let ch = 0; ch < 2; ch++)
      audio.getChannelData(ch).forEach((sample, i) => view.setInt16(i * 4 + 2 * ch, sample * 32768, true))
    return { rate: audio.sampleRate, channels: audio.numberOfChannels, bytes: Array.from(bytes) }
  })
  expect(played.rate).toBe(48000)
  expect(played.channels).toBe(2)
  expect(Buffer.from(played.bytes).equals(readFileSync(out).subarray(44))).toBe(true)
  await expect(page.getByLabel('Seek mix')).toHaveValue(String(frames))
  await page.getByRole('button', { name: 'Orders', exact: true }).click()
  await expect.poll(() => node.evaluate((source) => source!.context.state)).toBe('closed')
  await expect.poll(() => page.workers().length).toBe(0)
})
