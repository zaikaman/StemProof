import { createServer } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { build } from 'vite'
import { readdirSync,readFileSync } from 'node:fs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { arrangementSidecar, renderArrangement, verifiedDelivery } from '@stemproof/generated/stemproof.js'
import { importRecording, pack } from '../../apps/studio/src/audio/arrange'
import { publishStagedReview, pruneReviews } from '../../apps/workspace-service/src/reviews'
import { dashboardCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'
import { test, expect } from './offline'

const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
test('historical licensed multitrack master and private evidence stay paired through review and revocation', async ({
  page,
  browserName,
}, info) => {
  test.setTimeout(90000)
  const { app, sql, db, storage, files } = await dashboardCatalog()
  // Exercise the multipart wire body. WebKit omits file parts from intercepted postDataBuffer().
  const upload = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || (req.url !== '/api/v2/reviews' && req.url !== '/api/v2/reviews/uploads')) {
        res.writeHead(404).end()
        return
      }
      const response = await app.request(req.url, {
        method: 'POST',
        headers: { 'content-type': req.headers['content-type']! },
        body: new Uint8Array(await buffer(req)),
      })
      res
        .writeHead(response.status, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': 'http://localhost',
        })
        .end(Buffer.from(await response.arrayBuffer()))
    } catch {
      res.writeHead(500).end()
    }
  })
  await new Promise<void>((resolve) => upload.listen(0, '127.0.0.1', resolve))
  const address = upload.address()
  if (!address || typeof address === 'string') throw Error('Missing local review port')
  try {
    const read = (file: string) => readFileSync('fixtures/receipts/arrangement/' + file)
    const manifest = JSON.parse(read('manifest.json').toString())
    const catalog: { audio: string }[] = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8'))
    const sources = await Promise.all(
      catalog.map(({ audio }) =>
        importRecording(new File([new Uint8Array(readFileSync('fixtures/' + audio))], audio)),
      ),
    )
    const { packed } = pack({ sources, tracks: [], clips: [] })
    const recipe = Buffer.from(manifest.edition.recipe, 'hex')
    const wav = renderArrangement(recipe, packed)
    const backup = arrangementSidecar(read('manifest.json'), packed, read('proof.json'))
    const validators = readFileSync('fixtures/trust/validators.toml')
    const brief = read('brief.json')
    const policy = read('policy.json')
    const { orderId, orderDigest, txHash, payer, ledger } = JSON.parse(
      verifiedDelivery(wav, backup, brief, policy, validators),
    )
    expect(payer).toBe(manifest.purchase.payer)
    const label = JSON.parse(brief.toString()).label
    const id = randomUUID(),
      token = randomBytes(32).toString('base64url')
    const key = 'reviews/' + id + '/0.wav'
    const evidence = 'reviews/' + id + '/licensed.stpf'
    const version = {
      id: randomUUID(),
      label: 'Master · ' + txHash.slice(0, 12),
      notes: 'Licensed stereo master',
      durationSeconds: recipe.readUInt32BE(2) / 48000,
      versionNumber: 1,
      recipeHex: recipe.toString('hex'),
      key,
      checksum: hash(wav),
    }
    const input = {
      wallet: payer,
      projectTitle: label,
      campaignLabel: label,
      expiresInHours: 24,
      previewAllowed:true,multitrack: true,
      deliverableAllowed: true,
      orderId,
      orderDigest,
      txHash,
      briefJson: brief.toString(),
      reviewKitJson: JSON.stringify({ policy: policy.toString(), validators: validators.toString() }),
      versions: [version],
      deliveryIndex: 0,
    }
    // Start at the post-authorization boundary. No historical wallet secret is used.
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${orderId},${payer},${orderDigest},${txHash},${ledger},'{}',${manifest.purchase.items.reduce((n: number, i: { price: string }) => n + Number(i.price), 0)},${label})`
    await sql`insert into review_uploads(id,preview_count,has_delivery) values(${id},1,true)`
    // Firefox rejects synthetic localhost navigation in offline mode.
    // The offline fixture still aborts every unmatched request.
    if (browserName !== 'chromium') await page.context().setOffline(false)
    await workspaceHost(page, app)
    const outDir = info.outputPath('producer')
    await build({
      configFile: 'apps/studio/vite.config.ts',
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      build: {
        outDir,
        lib: {
          entry: 'apps/studio/test/multitrack-replay.jsx',
          formats: ['es'],
          fileName: () => 'entry.js',
          cssFileName: 'producer',
        },
        ...(process.env.STEMPROOF_COVERAGE || process.env.STEMPROOF_BROWSER_COVERAGE ? { sourcemap: 'inline' as const, minify: false } : {}),
      },
    })
    await page.route('http://localhost/replay', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/producer.css"><body><script type="module" src="/entry.js"></script>',
      }),
    )
    for (const file of readdirSync(outDir).filter(name=>/\.(js|css)$/.test(name)))
      await page.route('http://localhost/' + file, (route) => route.fulfill({ path: outDir + '/' + file }))
    await page.route('http://localhost/generated/stemproof_bg.wasm', (route) =>
      route.fulfill({ path: 'generated/stemproof_bg.wasm' }),
    )
    for (const [name, content] of Object.entries({
      'master.wav': wav,
      'master.stpf': backup,
      'brief.json': brief,
      'policy.json': policy,
      'validators.toml': validators,
    }))
      await page.route('http://localhost/' + name, (route) => route.fulfill({ body: Buffer.from(content) }))
    await page.goto('http://localhost/replay')
    const create = page.getByRole('button', { name: 'Create licensed link' })
    await page.getByText('Share a private client link').click()
    await expect(create).toBeDisabled()
    await page.getByLabel('I authorize sharing').check()
    await page.getByRole('button', { name: '1 day' }).click()
    for (const width of [1440, 390, 320, 768]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(
        (dark) => {
          document.documentElement.classList.toggle('dark', dark)
          document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
        },
        width === 1440 || width === 320,
      )
      await page.locator('.ar-panel').evaluate((node) => (node.scrollTop = 0))
      await page
        .locator('.ar-dialog')
        .screenshot({ path: info.outputPath('producer' + width + '.png'), animations: 'disabled' })
      expect(await page.locator('.ar-panel').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
        0,
      )
    }
    if (browserName === 'webkit')
      await page.route('http://localhost/api/v2/reviews/uploads', (route) =>
        route.continue({ url: 'http://127.0.0.1:' + address.port + '/api/v2/reviews/uploads' }),
      )
    const result = page.waitForResponse((r) => r.url().endsWith('/api/v2/reviews/uploads'))
    await create.click()
    const response = await result
    expect(response.status()).toBe(403)
    await expect(page.getByRole('alert')).toContainText('Wallet authorization failed')
    expect(await sql`select id from review_links`).toHaveLength(0)
    expect([...files.keys()].filter((key) => key.startsWith('reviews/'))).toHaveLength(0)
    files.set(evidence, backup)
    const changed = wav.slice()
    changed[80] = changed[80]! ^ 1
    files.set(key, changed)
    await expect(
      publishStagedReview(sql, storage, id, token, input, [{ ...version, checksum: hash(changed) }], hash(backup)),
    ).rejects.toThrow('Invalid licensed delivery')
    files.set(key, wav)
    await expect(
      publishStagedReview(
        sql,
        storage,
        id,
        token,
        { ...input, briefJson: readFileSync('fixtures/briefs/b.json', 'utf8') },
        [version],
        hash(backup),
      ),
    ).rejects.toThrow('Invalid licensed delivery')
    await publishStagedReview(sql, storage, id, token, input, [version], hash(backup))
    expect(await sql`select id from review_uploads`).toHaveLength(0)
    await page.goto('http://localhost/#review/' + token)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.getByLabel('Your name').fill('Review editor')
    await button('Approve').click()
    await page.getByText(/Decision history/).click()
    const preview=page.waitForEvent('download')
    await button('Save approved preview').click()
    expect(readFileSync(await (await preview).path()).equals(Buffer.from(wav))).toBe(true)
    await page.getByText(/Decision history/).click()
    await button('Delivery').click()
    await expect(page.getByText('Named recipient only')).toBeVisible()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const width of [1440, 390, 320, 768]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(
        (dark) => {
          document.documentElement.classList.toggle('dark', dark)
          document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
        },
        width === 1440 || width === 320,
      )
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: info.outputPath('client' + width + '.png'), fullPage: true })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    const packedDownload = page.waitForEvent('download')
    await button('Download private delivery ZIP').click()
    const bundle = await packedDownload
    await bundle.saveAs(info.outputPath('private.zip'))
    const archive = readFileSync(await bundle.path())
    expect(archive.includes(Buffer.from(wav))).toBe(true)
    expect(archive.includes(Buffer.from(backup))).toBe(true)
    expect(archive.includes(brief)).toBe(false)
    for (const [title, bytes] of [
      ['Download listening WAV', wav],
      ['Download private evidence backup', backup],
    ] as const) {
      const pending = page.waitForEvent('download')
      await button(title).click()
      const download = await pending
      expect(hash(readFileSync(await download.path()))).toBe(hash(bytes))
    }
    await button('Verify this edition').click()
    await expect(page.getByText('Matches producer-supplied brief')).toBeVisible({ timeout: 15000 })
    const inputSources = page.getByLabel('Verification input sources')
    await expect(inputSources).toContainText('Producer-supplied')
    await page.getByLabel('Use my own brief').setInputFiles({
      name: 'client.json', mimeType: 'application/json', buffer: Buffer.from(brief),
    })
    await expect(page.getByText('Matches supplied brief')).toBeVisible({ timeout: 15000 })
    await expect(inputSources.locator('.trust-source-group').filter({ hasText: 'Producer-supplied' })).toContainText('Policy, Validators')
    await expect(inputSources.locator('.trust-source-group').filter({ hasText: 'User-selected' })).toContainText('Brief')
    await expect(page.getByTestId('status-a')).toContainText(/pass/i, { timeout: 15000 })
    await sql`update review_links set revoked=true where id=${id}`
    for (const path of ['/deliverable', '/evidence', '/versions/' + version.id + '/audio']) {
      expect((await app.request('/api/v2/reviews/' + token + path)).status).toBe(410)
    }
    await pruneReviews(sql, storage)
    expect(files.has(evidence) || files.has(key)).toBe(false)
  } finally {
    upload.close()
    await db.close()
  }
})
