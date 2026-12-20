import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import { extract } from './pdf-text'
import { expect, test } from './offline'

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const compact = (s: string) => s.replace(/\s/g, '')
const statement = 'Signatures identify keys that signed these bytes. The payment evidence covers the listed transfers under the selected trust policy. Neither establishes copyright ownership, absence of undisclosed samples, or distributor acceptance.'

// Modify just the manifest. Preserve the three PCM fields and genuine receipt byte for byte.
function sample(wav: Buffer, replacement?: string) {
  const end = 44 + wav.readUInt32LE(40)
  const start = end + 18
  const next = start + wav.readUInt32LE(start - 4)
  const data = JSON.parse(wav.toString('utf8', start, next))
  if (replacement !== undefined) {
    data.privateTerms[0].agreement = replacement
    const manifest = Buffer.from(JSON.stringify(data))
    const tail = wav.subarray(next, end + 8 + wav.readUInt32LE(end + 4))
    const size = 10 + manifest.length + tail.length
    wav = Buffer.concat([wav.subarray(0, start), manifest, tail, Buffer.alloc(size % 2)])
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.writeUInt32LE(size, end + 4)
    wav.writeUInt32LE(manifest.length, start - 4)
  }
  return { wav, data }
}

async function download(page: Page, id: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()])
  return { bytes: await readFile(await file.path()), name: file.suggestedFilename() }
}

for (const [master, brief, status, reason] of [
  ['a', 'a', 'Pass', ''],
  ['b', 'a', 'Fail', 'CAMPAIGN_MISMATCH'],
  ['b', 'b', 'Pass', ''],
  ['a', 'a', 'Unknown', 'NO_POLICY'],
  ['a', 'a', 'Fail', 'TERMS_CHANGED'],
] as const) {
  test('offline report ' + master + '/' + brief + ' ' + status + ' ' + reason, async ({ page }) => {
    test.setTimeout(90_000)
    const altered = reason === 'TERMS_CHANGED'
    const unicode = 'CRLF\r\nA中فe\u0301音\u202e' + 'Ж'.repeat(800) + 'End'
    const { wav, data } = sample(await readFile('fixtures/masters/' + master + '.wav'), altered ? unicode : undefined)
    const policy = await readFile('fixtures/trust/policy.json')
    await page.goto(pathToFileURL(resolve('dist/verifier.html')).href)
    await page.getByTestId('brief').setInputFiles('fixtures/briefs/' + brief + '.json')
    if (status !== 'Unknown') {
      await page.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
      await page.getByTestId('validators').setInputFiles('fixtures/trust/validators.toml')
    }
    await page.getByTestId('wav-a').setInputFiles({ name: 'session.wav', mimeType: 'audio/wav', buffer: wav })
    await expect(page.getByTestId('status-a')).toContainText(status, { timeout: 25_000 })
    const report = JSON.parse((await download(page, 'json-a')).bytes.toString('utf8'))
    expect(report.overall).toBe(status.toLowerCase())
    if(status==='Pass'&&master==='a'){
      const summary=page.getByTestId('review-a').locator('details').filter({has:page.getByText('Production summary and offline checklist',{exact:true})}).first()
      await summary.locator('summary').first().click()
      for(const format of ['JSON','PDF']){
        const event=page.waitForEvent('download')
        await summary.getByRole('button',{name:'Save '+format,exact:true}).click()
        const bytes=await readFile(await (await event).path())
        const content=format==='JSON'?bytes.toString():compact(await extract(bytes))
        expect(content).toContain(report.context.editionDigest)
        for(const forbidden of [report.context.txHash,data.purchase.payer,data.purchase.items[0].payee,data.privateTerms[0].agreement]){
          expect(content).not.toContain(format==='JSON'?forbidden:compact(forbidden))
        }
      }
    }
    const pdf = await download(page, 'pdf-a')
    expect(pdf.name).toMatch(/\.pdf$/)
    const raw = await extract(pdf.bytes)
    const text = compact(raw)
    expect(text).toContain(compact(statement))
    expect(text).toContain(status.toUpperCase())
    if (reason) expect(text).toContain(reason)
    for (const finding of report.findings) expect(text).toContain(finding.reason)
    for (const id of ['campaignId', 'recipientId', 'editionDigest', 'masterDigest']) {
      expect(text).toContain(report.context[id])
    }
    if (status !== 'Unknown') {
      expect(text).toContain(sha(policy))
      expect(text).toContain(new Date(+JSON.parse(policy.toString()).issuedAt * 1000).toISOString().slice(0, 10))
      expect(text).toContain(report.context.txHash)
      expect(text).toContain(report.context.networkId)
      expect(text).toContain(String(report.context.ledger))
      expect(text).toContain(new Date(+report.context.purchasedAt * 1000).toISOString().slice(0, 10))
      for(const price of [2,3,4])expect(text).toContain(price+'0000000stroops')
    }
    await page.getByRole('button', { name: 'Save agreements' }).click()
    for (const slot of [0, 1, 2]) {
      const file = await download(page, 'original-a-' + slot)
      const expected = Buffer.from(data.privateTerms[slot].agreement)
      expect(file.bytes.equals(expected)).toBe(true)
      expect(file.name).toMatch(/^agreement-[0-2]-(unverified|verified)\.txt$/)
      expect(text).toContain(sha(expected))
      expect(text).toContain(data.purchase.items[slot].payee)
      if (altered && slot === 0) {
        expect(file.name).toContain('unverified')
        expect(text).toContain('EscapedUnicode')
        const tokens = raw.match(/U\+[A-F0-9]{4,6}/g) ?? []
        expect(tokens.map(t => String.fromCodePoint(parseInt(t.slice(2), 16))).join('')).toContain(unicode)
      }
    }
  })
}
