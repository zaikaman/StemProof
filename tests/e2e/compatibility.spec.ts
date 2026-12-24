import { test, expect } from './offline'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'
import { CANONICAL_SAMPLE_RATE, encodePcmWav } from '../setup/audio-fixtures'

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


test('Studio analyses a recording before publishing and preserves artist edits', async ({page}) => {
  const {app,db} = await studioCatalog()
  try {
    await workspaceHost(page,app)
    await page.goto('http://localhost/#publish')
    const dialog = page.getByRole('region', { name: 'Publish recording' })
    await dialog.getByLabel('Choose recording').setInputFiles({
      name:'chords.wav',mimeType:'audio/wav',buffer:Buffer.from(generateRhythmicAMinorWav())
    })
    await expect(dialog.getByText(/Local estimate/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Continue to details' }).click()
    await dialog.getByLabel('Artist',{exact:true}).fill('Rehearsal')
    await dialog.locator('summary').first().click()
    await expect(dialog.getByLabel('BPM')).toHaveValue('120')
    await expect(dialog.getByLabel('Key',{exact:true})).not.toHaveValue('')
    await dialog.getByRole('button', { name: 'Back to audio' }).click()
    await dialog.getByLabel('Replace file').setInputFiles({
      name:'chords.wav',mimeType:'audio/wav',buffer:Buffer.from(generateRhythmicAMinorWav())
    })
    await expect(dialog.getByText(/Local estimate/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Continue to details' }).click()
    await expect(dialog.getByLabel('Artist',{exact:true})).toHaveValue('Rehearsal')
  } finally { await db.close() }
})
