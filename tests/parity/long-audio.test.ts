import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { initSync, importMono, renderMix, review } from '@stemproof/generated/stemproof.js'
import { encodeArrangement } from '../../apps/studio/src/timeline/recipe'
import { encodePcmWav, generateCanonicalMonoWav, MAX_CANONICAL_FRAMES } from '../setup/audio-fixtures'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

function recipe(masterFrames: number) {
  return encodeArrangement({ masterFrames, tracks: [0, 1, 2].map(() => ({
    inFrame: 0, outFrame: masterFrames, startFrame: 0, gainQ16: 65536, mute: false,
  })) }, 0)
}

test.each([60, 120])('%is mix reproduces every frame and both verifiers require evidence', seconds => {
  const frames = 48000 * seconds
  const source = generateCanonicalMonoWav(seconds, 220, 0.25)
  const { offset, frames: imported } = JSON.parse(importMono(source))
  expect(imported).toBe(frames)
  const pcm = source.subarray(offset)
  const mix = renderMix(recipe(frames), pcm, pcm, pcm).takePcm()
  const mono = new Int16Array(pcm.buffer, pcm.byteOffset, frames)
  const stereo = new Int16Array(mix.buffer, mix.byteOffset, frames * 2)
  for (let i = 0; i < frames; i++) {
    const sample = mono[i]! * 3
    if (stereo[2*i] !== sample || stereo[2*i+1] !== sample) throw Error('Mismatch at frame ' + i)
  }
  const wav = encodePcmWav(stereo, 48000, 2)
  const dir = mkdtempSync(join(tmpdir(), 'long-audio-'))
  try {
    const path = join(dir, 'mix.wav')
    writeFileSync(path, wav)
    const files = ['fixtures/briefs/a.json', 'fixtures/trust/policy.json', 'fixtures/trust/validators.toml'] as const
    const [brief, policy, validators] = files
    const { report } = JSON.parse(review(wav, undefined, readFileSync(brief), readFileSync(policy), readFileSync(validators)))
    expect(report.overall).toBe('unknown')
    expect(report.findings).toContainEqual(expect.objectContaining({ reason: 'EVIDENCE_MISSING' }))
    const cli = process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'
    const result = spawnSync(cli, ['verify', path, '--json', '--brief', brief, '--policy', policy, '--validators', validators], { encoding: 'utf8' })
    expect(result.status, result.stderr).toBe(2)
    expect(JSON.parse(result.stdout)).toStrictEqual(report)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)

test('rejects one frame over two minutes', () => {
  const source = generateCanonicalMonoWav((MAX_CANONICAL_FRAMES + 1) / 48000)
  expect(() => importMono(source)).toThrow()
  const pcm = source.subarray(44, source.length - 2)
  expect(() => renderMix(recipe(MAX_CANONICAL_FRAMES + 1), pcm, pcm, pcm)).toThrow()
})
