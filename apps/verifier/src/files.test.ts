// @vitest-environment happy-dom
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { date, read, readWavForReview, samples, sha256, wavFrames } from './files'

const fixture = (name: string) => new Uint8Array(readFileSync('fixtures/' + name))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

class ControlledFileReader {
  static instances: ControlledFileReader[] = []
  result: ArrayBuffer | string | null = null
  onload: (() => void) | null = null
  onloadend: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  readAsArrayBuffer(_file: File) {
    ControlledFileReader.instances.push(this)
  }
  abort() {}
}

describe('verifier file reads', () => {
  test('rejects empty, oversize and aborted inputs before reading', () => {
    const signal = new AbortController().signal
    expect(() => read(new File([], 'empty.wav'), 'wav', signal)).toThrow('This file is empty.')
    expect(() => read({ size: 96 * 1024 ** 2 + 1 } as File, 'wav', signal)).toThrow('Choose a file no larger than 96 MiB.')
    expect(() => read({ size: 149 * 1024 ** 2 + 1 } as File, 'backup', signal)).toThrow('Choose a file no larger than 149 MiB.')
    expect(() => read({ size: 128 * 1024 + 1 } as File, 'brief', signal)).toThrow('Choose a file no larger than 128 KiB.')
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    expect(() => read(new File(['x'], 'a.json'), 'brief', controller.signal)).toThrow('cancelled')
  })

  test('reads WAV and trust files and validates RIFF headers', async () => {
    const signal = new AbortController().signal
    const wav = fixture('masters/a.wav')
    expect(await read(new File([wav], 'a.wav'), 'wav', signal)).toEqual(wav)
    expect(await read(new File([wav], 'a.stpf'), 'backup', signal)).toEqual(wav)

    const bad = new File(['not a riff file'], 'bad.wav')
    await expect(read(bad, 'wav', signal)).rejects.toThrow('Choose a RIFF WAV or FLAC master.')
    const flacHeader = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22])
    expect(await read(new File([flacHeader], 'mix.flac'), 'wav', signal)).toEqual(flacHeader)
    expect(samples(flacHeader, undefined, false)).toBeUndefined()
    const brief = new File(['{"schema":"stemproof/brief/1"}'], 'brief.json')
    expect(new Uint8Array(await read(brief, 'brief', signal))).toEqual(
      new Uint8Array(await brief.arrayBuffer()),
    )
  }, 15_000)

  test('handles reader errors, aborts, changed files and missing results', async () => {
    vi.stubGlobal('FileReader', ControlledFileReader)
    const signal = new AbortController().signal
    const file = new File(['x'], 'x.json')
    const pending = read(file, 'brief', signal)
    const wrong = ControlledFileReader.instances.at(-1)!
    wrong.result = 'text'
    wrong.onload?.()
    await expect(pending).rejects.toThrow('The file changed while reading. Select it again.')

    const aborted = new AbortController()
    const aborting = read(file, 'brief', aborted.signal)
    const reader = ControlledFileReader.instances.at(-1)!
    aborted.abort(new Error('aborted mid-read'))
    reader.onabort?.()
    await expect(aborting).rejects.toThrow('aborted mid-read')

    const failed = read(file, 'brief', signal)
    const broken = ControlledFileReader.instances.at(-1)!
    broken.onerror?.()
    await expect(failed).rejects.toThrow('Unable to read this file. Choose another file.')

    const loaded = read(file, 'brief', signal)
    const good = ControlledFileReader.instances.at(-1)!
    good.result = await file.arrayBuffer()
    good.onload?.()
    good.onloadend?.()
    expect(await loaded).toEqual(new Uint8Array(await file.arrayBuffer()))
  })
})

describe('audio samples and helpers', () => {
  test('extracts master and stem PCM after verifier validation', () => {
    const wav = fixture('masters/a.wav')
    const withBackup = samples(wav, fixture('masters/a.stpf'), true)
    expect(withBackup?.master.length).toBe(720_000 * 2)
    expect(withBackup?.stems).toHaveLength(3)
    expect(withBackup?.stems[0]?.length).toBe(720_000)
    expect(withBackup?.masterOffset).toBe(44)

    const withoutStpf = wav.slice(0, 44 + 2_880_000)
    const withoutBackup = samples(withoutStpf, undefined, true)
    expect(withoutBackup?.stems).toEqual([])
    expect(samples(wav, fixture('masters/a.stpf'), false)?.stems).toEqual([])

    const badChunk = fixture('masters/a.wav')
    new DataView(badChunk.buffer).setUint32(40, 0x7fffffff, true)
    expect(samples(badChunk, undefined, false)).toBeUndefined()

    const noData = fixture('masters/a.wav').slice(0, 20)
    new DataView(noData.buffer).setUint32(16, 0, true)
    expect(samples(noData, undefined, false)).toBeUndefined()
  })

  test('hashes bytes and formats UTC dates', async () => {
    expect(await sha256(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(date('0')).toBe('1970-01-01 00:00:00 UTC')
    expect(date('1797531444')).toBe('2026-12-17 18:17:24 UTC')
    expect(date(1797531444)).toBe('Unavailable')
    expect(date('12a')).toBe('Unavailable')
    expect(date('999999999999999999')).toBe('999999999999999999 UTC seconds')
  })

  test('streams past ignored RIFF chunks over 8 MiB and reports frame count', async () => {
    const signal = new AbortController().signal
    const base = fixture('masters/a.wav')
    const junkSize = 9 << 20
    const padded = new Uint8Array(base.byteLength + 8 + junkSize)
    padded.set(base, 0)
    const view = new DataView(padded.buffer)
    view.setUint32(4, padded.byteLength - 8, true)
    padded.set([0x4a, 0x55, 0x4e, 0x4b], base.byteLength)
    view.setUint32(base.byteLength + 4, junkSize, true)

    const compacted = await readWavForReview(new File([padded], 'big.wav'), signal)
    expect(compacted.byteLength).toBe(base.byteLength)
    expect(compacted).toEqual(base)
    expect(wavFrames(compacted)).toBe(720_000)

    const badPad = padded.slice()
    badPad.set([0x4a, 0x55, 0x4e, 0x4b], base.byteLength)
    new DataView(badPad.buffer).setUint32(base.byteLength + 4, junkSize - 1, true)
    badPad[padded.byteLength - 1] = 1
    const badPadStub = await readWavForReview(new File([badPad], 'pad.wav'), signal)
    expect(badPadStub.byteLength).toBeLessThan(64)
  })
})
