import { expect, test } from './offline'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

for (const width of [390, 1440]) {
  test('offline multitrack render at ' + width, async ({page}, info) => {
    await page.setViewportSize({width,height:900})
    await page.goto(pathToFileURL(resolve('dist/studio-offline.html')).href)
    const menu = page.getByRole('button', { name: 'Toggle menu' })
    if (await menu.isVisible()) await menu.click()
    await page.getByRole('button', { name: 'Studio', exact: true }).click()
    const mix = page.locator('.arrange')
    const heading = mix.getByRole('heading')
    const start = await heading.innerText()
    await expect(mix.locator('input[type=file]')).toBeEnabled()
    const dataTransfer = await page.evaluateHandle(bytes => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'drums.wav', { type: 'audio/wav' }))
      return transfer
    }, readFileSync('fixtures/audio/drums.wav'))
    await mix.dispatchEvent('dragover', { dataTransfer })
    await expect(heading).toHaveText('Drop files here')
    await mix.dispatchEvent('dragleave')
    await dataTransfer.dispose()
    await expect(heading).toHaveText(start)
    await mix.locator('input[type=file]').setInputFiles(['drums','bass','keys','mix'].map(n=>resolve('fixtures/audio/'+n+'.wav')))
    await expect(mix.getByRole('region')).toHaveCount(4)
    await mix.getByRole('button', { name: 'Undo' }).click()
    await expect(heading).toHaveText(start)
    await page.getByRole('button', { name: 'Redo' }).click()
    await expect(mix.getByRole('region')).toHaveCount(4)
    const first = mix.getByRole('region').first()
    await first.getByText('Repeat').click()
    await first.getByText('Layer').first().click()
    await expect(mix.getByRole('region')).toHaveCount(5)
    await first.getByLabel('Pan').press('End')
    await first.getByLabel('Mute').check()
    await first.getByLabel('Mute').uncheck()
    await first.locator('.ar-fades summary').click()
    await first.getByLabel('Fade in seconds').fill('1.5')
    await first.getByLabel('Fade out seconds').fill('3')
    await expect(first.locator('.ar-clip .ar-envelope')).toHaveCount(1)
    await first.locator('.ar-fades').scrollIntoViewIfNeeded()
    await page.screenshot({path:info.outputPath('fades'+width+'.png')})
    await expect(mix).toContainText('4 recordings · 6 clips')
    await mix.getByRole('button',{name:'Render draft'}).click()
    const wavLink = mix.getByText('Download draft WAV')
    await expect(wavLink).toBeVisible({timeout:10000})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({path:info.outputPath('mix.png')})
    const download = async (name:string) => {
      const wait = page.waitForEvent('download')
      await mix.getByText(name).click()
      const file = await wait
      const dest = info.outputPath(file.suggestedFilename())
      await file.saveAs(dest)
      return dest
    }
    const wav = await download('Download draft WAV')
    const recipe = await download('Save arrangement')
    const sources = await download('Save original recordings')
    expect(readFileSync(recipe)[0]).toBe(3)
    const out = info.outputPath('cli.wav')
    execFileSync(resolve(process.platform==='win32'?'dist/stemproof.exe':'dist/stemproof'),['arrange',recipe,'--sources',sources,'--out',out])
    const bytes = readFileSync(wav)
    expect(bytes.equals(readFileSync(out))).toBe(true)
    expect(bytes.readUInt16LE(22)).toBe(2)
    expect(bytes.some((_,i)=>i>=44 && i%4===0 && bytes.readInt16LE(i)!==bytes.readInt16LE(i+2))).toBe(true)
    await first.getByText('Remove').first().click()
    await expect(wavLink).toBeHidden()
  })
}
