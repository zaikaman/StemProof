import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

export async function checkMatrix(dir) {
  const file = name => resolve(dir, name)
  const reports = JSON.parse(readFileSync(file('verified.json')))
  const names = Object.keys(reports)
  assert.equal(names.length, 8)
  const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] })
  try {
    const page = await browser.newPage({ offline: true, viewport: { width:1440, height:960 } })
    await page.goto(pathToFileURL(resolve('dist/verifier.html')).href)
    await page.getByLabel('Open campaign and recordings').setInputFiles(['brief.json','policy.json','validators.toml'].map(file))
    const panel = page.locator('.batch-check')
    await panel.locator(':scope > summary').click()
    await panel.getByLabel('Choose files').setInputFiles(names.flatMap(n => [file(n+'.wav'),file(n+'.stpf')]))
    await panel.locator('.delivery-spec summary').click()
    const save = async (button,name) => {
      const download = page.waitForEvent('download')
      await panel.getByRole('button',{name:button}).click()
      await (await download).saveAs(file(name))
    }
    for (const name of names.slice(1)) {
      const field = panel.locator('fieldset').filter({hasText:name+'.wav'})
      await field.getByLabel('Approval').selectOption('approved')
    }
    await save('Download delivery brief','rehearsal-delivery.json')
    await page.getByTestId('brief').setInputFiles(file('rehearsal-delivery.json'))
    await expect(panel.getByText('Deliver · Yes',{exact:true})).toHaveCount(7,{timeout:60000})
    await expect(panel.locator('article').first()).toContainText('Deliver · No')
    await save('Export combined report (JSON)','delivery-matrix.json')
    const matrix = JSON.parse(readFileSync(file('delivery-matrix.json')))
    assert.deepEqual(matrix.missingEditions,[])
    assert.equal(matrix.deliverable,7)
    for (const row of matrix.results) {
      const name = row.name.slice(0,-4)
      assert.equal(row.report.context.editionDigest,reports[name].context.editionDigest)
      assert.equal(row.payment,'Pass')
      assert.equal(row.campaign,'Pass')
      if (name !== 'master') {
        const native = JSON.parse(execFileSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
          ['verify',row.name,'--backup',name+'.stpf','--brief','rehearsal-delivery.json','--policy','policy.json',
            '--validators','validators.toml','--json'],{cwd:dir,encoding:'utf8'}))
        assert.deepEqual(native,row.report)
      }
    }
    await page.setViewportSize({width:1440,height:Math.ceil((await panel.boundingBox()).height)+500})
    await panel.screenshot({path:file('matrix.png')})
    console.log('Offline matrix and CLI agree on seven requested editions. Master excluded.')
  } finally { await browser.close() }
}
