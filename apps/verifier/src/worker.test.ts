/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const read = (path: string) => new Uint8Array(readFileSync('fixtures/' + path))
const post = vi.fn()
let wasmModule: WebAssembly.Module

// Rebuild a private WAV with one altered source sample, matching the parity suite.
function changedSource(): Uint8Array {
  const original = readFileSync('fixtures/masters/a.wav')
  const offset = 44 + original.readUInt32LE(40)
  let cursor = offset + 14
  const fields = Array.from({ length: 5 }, () => {
    const size = original.readUInt32LE(cursor)
    cursor += 4 + size
    return original.subarray(cursor - size, cursor)
  })
  const sources = fields.slice(1, 4).map(field => Buffer.from(field))
  sources[0]![0] = sources[0]![0]! ^ 1
  const uint = (n: number) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(n)
    return b
  }
  const payload = Buffer.concat([
    original.subarray(offset + 8, offset + 14),
    ...[fields[0]!, ...sources, fields[4]!].flatMap(field => [uint(field.length), field]),
  ])
  const wav = Buffer.concat([
    original.subarray(0, offset),
    Buffer.from('stpf'),
    uint(payload.length),
    payload,
    Buffer.alloc(payload.length % 2),
  ])
  wav.writeUInt32LE(wav.length - 8, 4)
  return new Uint8Array(wav)
}

beforeAll(async () => {
  vi.stubGlobal('self', { postMessage: post })
  wasmModule = await WebAssembly.compile(readFileSync('generated/stemproof_bg.wasm'))
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe('verifier worker', () => {
  test('reports initialization and review failures, then returns playable results', async () => {
    await import('./worker')
    const onmessage = (globalThis.self as unknown as { onmessage: (event: { data: Record<string, unknown> }) => void }).onmessage

    onmessage({ data: { wav: new Uint8Array(), brief: new Uint8Array(), policy: new Uint8Array(), validators: new Uint8Array() } })
    expect(post).toHaveBeenLastCalledWith({ error: 'INIT_FAILED' })

    const base = {
      wav: read('masters/a.wav'),
      brief: read('briefs/a.json'),
      policy: read('trust/policy.json'),
      validators: read('trust/validators.toml'),
    }
    onmessage({ data: { ...base, wasmModule } })
    const first = post.mock.calls.at(-1)
    expect(first?.[0].result.report.overall).toBe('pass')
    expect(first?.[0].result.audio.master).toBeInstanceOf(Int16Array)
    expect(first?.[0].result.audio.stems).toHaveLength(3)
    expect(first?.[1].transfer).toHaveLength(1)
    expect(first?.[1].transfer[0]).toBe(first?.[0].result.audio.master.buffer)

    const orbit = {
      wav: read('orbit/masters/b.wav'),
      brief: read('orbit/briefs/a.json'),
      policy: read('orbit/trust/policy.json'),
      validators: base.validators,
    }
    onmessage({ data: orbit })
    const winter = post.mock.calls.at(-1)?.[0].result
    expect(winter.report.overall).toBe('fail')
    expect(winter.verifiedCheckout).toBe(JSON.parse(new TextDecoder().decode(orbit.policy)).checkout)
    onmessage({ data: { ...orbit, validators: new Uint8Array() } })
    expect(post.mock.calls.at(-1)?.[0].result.verifiedCheckout).toBeUndefined()

    onmessage({ data: { ...base, wav: read('masters/stripped.wav') } })
    const stripped = post.mock.calls.at(-1)
    expect(stripped?.[0].result.audio).toBeDefined()

    onmessage({ data: { ...base, wasmModule: undefined } })
    expect(post.mock.calls.at(-1)?.[0].result.report.overall).toBe('pass')

    onmessage({ data: { ...base, wav: new Uint8Array([1, 2, 3]) } })
    const damaged = post.mock.calls.at(-1)?.[0].result
    expect(damaged.report.overall).toBe('fail')
    expect(damaged.audio).toBeUndefined()

    onmessage({ data: { ...base, wav: changedSource() } })
    const sourceError = post.mock.calls.at(-1)?.[0].result
    expect(sourceError.report.findings.some((f: { reason: string }) => f.reason === 'SOURCE_MISMATCH')).toBe(true)
    expect(sourceError.audio.stems).toEqual([])

    onmessage({ data: { ...base, wav: new Uint8Array([1, 2, 3]), brief: undefined as unknown as Uint8Array } })
    expect(post).toHaveBeenLastCalledWith({ error: 'REVIEW_FAILED' })

    onmessage({ data: { ...base, includeAudio: false } })
    const noAudio = post.mock.calls.at(-1)
    expect(noAudio?.[0].result.report.overall).toBe('pass')
    expect(noAudio?.[0].result.audio).toBeUndefined()
    expect(noAudio?.[0].result.frames).toBe(720_000)
    expect(noAudio?.[1].transfer).toEqual([])

    const strippedWav = read('masters/stripped.wav')
    onmessage({ data: { kind: 'batch', ...base, wav: strippedWav, backup: undefined, hasBackups: true } })
    const needs = post.mock.calls.at(-1)
    expect(needs?.[0].needsBackup?.frames).toBe(720_000)
    expect(needs?.[0].needsBackup?.masterDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(needs?.[1].transfer).toEqual([strippedWav.buffer])

    onmessage({ data: { kind: 'batch', ...base, hasBackups: true } })
    const embeddedBatch = post.mock.calls.at(-1)
    expect(embeddedBatch?.[0].result.report.overall).toBe('pass')
    expect(embeddedBatch?.[0].result.audio).toBeUndefined()
    expect(embeddedBatch?.[0].result.frames).toBe(720_000)

    const orbitBackup = read('orbit/masters/a.stpf')
    const orbitStripped = read('orbit/masters/stripped.wav')
    onmessage({
      data: {
        kind: 'batch',
        wav: orbitStripped,
        backup: orbitBackup,
        brief: read('orbit/briefs/a.json'),
        policy: read('orbit/trust/policy.json'),
        validators: base.validators,
        hasBackups: true,
        withBackupMeta: true,
      },
    })
    const pairedBatch = post.mock.calls.at(-1)
    expect(pairedBatch?.[0].result.report.overall).toBe('pass')
    expect(pairedBatch?.[0].result.backupMeta?.masterDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(pairedBatch?.[0].result.backupMeta?.sha256).toMatch(/^[0-9a-f]{64}$/)

    onmessage({ data: { kind: 'hash-init' } })
    expect(post.mock.calls.at(-1)?.[0]).toEqual({ hashAck: true })
    onmessage({ data: { kind: 'hash-update', chunk: new TextEncoder().encode('ab') } })
    onmessage({ data: { kind: 'hash-update', chunk: new TextEncoder().encode('c') } })
    onmessage({ data: { kind: 'hash-finish' } })
    expect(post.mock.calls.at(-1)?.[0]).toEqual({
      sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    })
  })
})
