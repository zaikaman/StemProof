import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { writeFileSync, readFileSync } from 'node:fs'
import { checkMatrix } from './editionMatrix.live.mjs'
import * as wasm from '../../../generated/stemproof.js'

export async function rehearseEditions(page, dir, master) {
  const panel = page.locator('.commercial-editions')
  const summary = panel.locator('summary')
  const saved = panel.getByRole('group', {name:'Saved editions'})
  const read = name => readFileSync(resolve(dir, name))
  const reports = { master }
  const keys = execFileSync(process.execPath, ['scripts/review-public-key.mjs'])
  writeFileSync(resolve(dir,'review-keys.json'), keys)
  const duration = name => JSON.parse(wasm.importRecording(read(name + '.wav'))).frames / 48000
  const write = () => writeFileSync(resolve(dir, 'verified.json'), JSON.stringify(reports, null, 2))
  wasm.initSync({module: readFileSync('generated/stemproof_bg.wasm')})
  write()
  assert.equal(duration('master'), 45)
  assert.equal(new Set(master.context.transfers.map(t => t.payee)).size, 3)
  await summary.click()
  for (const [format, seconds] of Object.entries({
    commercial:30, social:15, bumper:6, instrumental:45, voiceover:45, ending:45, clean:45,
  })) {
    await panel.locator('select').selectOption(format)
    if (format === 'instrumental' || format === 'clean') {
      await panel.getByRole('checkbox').last().check()
    }
    if (format === 'clean') {
      await panel.getByLabel('End (s)').fill('4')
      await panel.getByLabel('Start (s)').fill('3')
    }
    const sign = panel.getByRole('button',{name:'Sign and verify edition'})
    assert(await sign.isEnabled(), await panel.getByRole('status').last().innerText())
    await sign.click()
    await expect(panel.locator('strong').first()).toContainText(format + '-', {timeout:30000})
    for (const ext of ['wav','stpf']) {
      const file = page.waitForEvent('download')
      await page.locator('.ar-files button').filter({hasText:'master.' + ext}).click()
      await (await file).saveAs(resolve(dir,format+'.'+ext))
    }
    if (format === 'ending') {
      const stop = 44 + (seconds - 2) * 48000 * 4
      assert(read('ending.wav').subarray(44,stop).equals(read('master.wav').subarray(44,stop)))
    }
    const report = JSON.parse(execFileSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
      ['verify',format+'.wav','--backup',format+'.stpf','--brief','brief.json','--policy','policy.json',
        '--validators','validators.toml','--json'],{cwd:dir,encoding:'utf8'}))
    assert.equal(report.overall,'pass')
    for (const key of ['txHash','ledger','orderDigest','transfers']) assert.deepEqual(report.context[key],master.context[key])
    assert.equal(duration(format),seconds)
    for (const other of Object.values(reports)) {
      assert.notEqual(report.context.editionDigest,other.context.editionDigest)
      assert.notEqual(report.context.masterDigest,other.context.masterDigest)
    }
    reports[format]=report
    write()
    await reviewCut(page,dir,format,report,keys)
    console.log('Signed and verified',format,seconds,report.context.editionDigest)
  }
  const count = await saved.getByRole('button').count()
  assert(count >= 7)
  await saved.getByRole('button').first().click()
  await expect(panel.locator('strong').first()).toContainText('commercial-')
  await expect(saved.getByRole('button')).toHaveCount(count)
  await checkMatrix(dir)
}

async function reviewCut(page, dir, format, report, keys) {
  const share = page.locator('.delivery-share')
  await share.locator('summary').click()
  await share.getByLabel(/I authorize/).check()
  await share.getByRole('button',{name:'Create licensed link'}).click()
  const field = share.getByLabel('Private link')
  await expect(field).toBeVisible({ timeout: 15000 })
  const url = new URL(await field.inputValue())
  assert.equal(url.origin, new URL(page.url()).origin)
  const client = await page.context().newPage()
  try {
    await client.goto(url.href)
    await client.getByLabel('Your name').fill('StemProof rehearsal operator')
    await client.getByLabel('Decision note (optional)').fill('Testnet workflow check only. No external client approval.')
    await client.getByRole('button',{name:'Approve',exact:true}).click()
    await expect(client.locator('.cr-verdict')).toContainText('Approved', {timeout:15000})
    await client.locator('summary').filter({hasText:'Decision history'}).click()
    const download = client.waitForEvent('download')
    await client.getByRole('button',{ name:'Save JSON',exact:true }).click()
    const path = resolve(dir,format+'.decision.json')
    await (await download).saveAs(path)
    const checked = JSON.parse(wasm.verifyDecision(readFileSync(path),keys,readFileSync(resolve(dir,format+'.wav'))))
    assert.equal(checked.overall,'pass')
    assert.equal(checked.event.editionDigest,report.context.editionDigest)
    assert.equal(checked.event.orderDigest,report.context.orderDigest)
    assert.equal(checked.event.campaignId,report.context.campaignId)
    assert.equal(checked.event.decision,'approved')
    await page.getByRole('button',{name:'Check latest decision',exact:true}).click()
    await expect(page.locator('.sp-order-summary')).toContainText('Approved on',{timeout:15000})
  } finally {
    await client.close()
  }
}
