import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { chromium, expect } from '@playwright/test'
import * as wasm from '../../generated/stemproof.js'
import { ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
const dir = resolve('.local', ARRANGEMENT.epoch, 'permission')
const read = (name) => readFileSync(resolve(dir, name))
const brief = JSON.parse(read('brief.json'))
const { order, txHash } = JSON.parse(read('order.json'))
const sale = JSON.parse(read('sale.json'))
assert.equal(txHash, sale.tx_hash)
const policy = JSON.parse(read('policy.json'))
assert.equal(policy.checkout, ARRANGEMENT.checkout)
assert.equal(policy.deploymentWasmHash, ARRANGEMENT.deploymentWasmHash)
assert.equal(policy.firstLedger, ARRANGEMENT.firstLedger)
assert.equal(order.purchase.items[2].price, '70000000')
assert.equal(order.purchase.items[2].allowedFlags, 1151)
assert.equal(order.privateTerms[2].flags, 127)
assert.equal(order.privateTerms[2].campaignId, brief.campaignId)
assert.equal(order.privateTerms[2].recipientId, brief.recipientId)
wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
for (const [name, changed, reason] of [
  ['brief', brief],
  ['mismatch', { ...brief, campaignId: '00'.repeat(32) }, 'CAMPAIGN_MISMATCH'],
  ['recipient', { ...brief, recipientId: '00'.repeat(32) }, 'RECIPIENT_MISMATCH'],
  ['end', { ...brief, useAt: order.privateTerms[2].validUntil }, 'OUT_OF_SCOPE'],
]) {
  const file = name + '.json'
  if (name !== 'brief') writeFileSync(resolve(dir, file), JSON.stringify(changed))
  const result = spawnSync(
    resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
    [
      'verify',
      'master.wav',
      '--backup',
      'master.stpf',
      '--brief',
      file,
      '--policy',
      'policy.json',
      '--validators',
      'validators.toml',
      '--json',
    ],
    { cwd: dir, encoding: 'utf8' },
  )
  const native = JSON.parse(result.stdout)
  const web = JSON.parse(
    wasm.review(
      read('master.wav'),
      read('master.stpf'),
      read(file),
      read('policy.json'),
      read('validators.toml'),
    ),
  ).report
  assert.deepEqual(native, web)
  assert.equal(native.context.txHash, txHash)
  assert.equal(native.context.ledger, Number(sale.ledger))
  assert(native.findings.some((f) => f.reason === 'TRANSFERS_MATCH'))
  assert.equal(native.overall, reason ? 'fail' : 'pass')
  if (reason) assert(native.findings.some((f) => f.reason === reason))
  console.log(name, native.overall, native.context.ledger, native.findings.map((f) => f.reason).join(','))
}
const browser = await chromium.launch()
try {
  const c = await browser.newContext({ offline: true })
  const page = await c.newPage()
  await page.goto(pathToFileURL(resolve('dist/verifier.html')).href + '#verify')
  await page
    .getByLabel('Open campaign and recordings')
    .setInputFiles(
      ['master.wav', 'master.stpf', 'brief.json', 'policy.json', 'validators.toml'].map((n) =>
        resolve(dir, n),
      ),
    )
  const status = page.getByTestId('status-a')
  await expect(status).toContainText(/pass/i, { timeout: 20000 })
  const payments = page.getByRole('tab', { name: 'Payments' })
  await payments.click()
  const panel = page.locator('.payments-section')
  await expect(panel).toContainText('3 transfers · 3 wallets')
  await expect(panel).toContainText('11 XLM')
  await panel.screenshot({ path: resolve(dir, 'payments.png') })
  await page.getByTestId('brief').setInputFiles(resolve(dir, 'mismatch.json'))
  await expect(status).toContainText(/fail/i)
  await payments.click()
  await expect(panel).toContainText('11 XLM')
  console.log('Offline browser passed matching scope and rejected switched campaign with settlement intact')
} finally {
  await browser.close()
}
