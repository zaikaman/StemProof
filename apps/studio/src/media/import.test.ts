import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { importMonoFile } from './import'

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

const wav = () => new Uint8Array(readFileSync('fixtures/audio/drums.wav'))

describe('mono WAV import', () => {
  test('accepts aligned mono PCM and checks the expected digest', async () => {
    const bytes = wav()
    const file = new File([bytes], 'drums.wav')
    const source = await importMonoFile(file)
    expect(source.digest).toMatch(/^[a-f0-9]{64}$/)
    expect(source.frames).toBeGreaterThan(0)
    expect(source.pcm.byteLength).toBe(source.frames * 2)
    expect(source.file).toBe(file)
    expect(source.hasMetadata).toBe(bytes.length !== 44 + source.frames * 2)
    expect((await importMonoFile(file, source.digest)).digest).toBe(source.digest)
    await expect(importMonoFile(file, '0'.repeat(64)))
      .rejects.toThrow('This recording differs from the expected source fingerprint.')
  })

  test('rejects oversized, damaged and mis-sized recordings', async () => {
    await expect(importMonoFile({ size: 41 * 1024 * 1024 } as File))
      .rejects.toThrow('WAV exceeds the 40 MiB limit.')
    await expect(importMonoFile(new File(['not a wav'], 'bad.wav')))
      .rejects.toThrow('Damaged or unsupported WAV (BAD_RIFF). Export a new mono PCM16 WAV at 48 kHz.')
  })
})
