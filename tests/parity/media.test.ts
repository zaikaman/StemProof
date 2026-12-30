import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  diffAudio,
  embedEvidence,
  importRecording,
  ingestAudio,
  initSync,
  peekEvidenceMasterDigest,
  renditionDigest,
  resampleToCanonical,
  review,
  reviewRendition,
} from '@stemproof/generated/stemproof.js'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

function sha256Hex(prefix: string, bytes: Uint8Array): string {
  const h = createHash('sha256')
  h.update(prefix)
  const len = Buffer.alloc(8)
  len.writeBigUInt64BE(BigInt(bytes.length))
  h.update(len)
  h.update(bytes)
  return h.digest('hex')
}

describe('media ingest, FLAC/WAV evidence, diff diagnostics, and rendition WASM exports', () => {
  it('normalizes FLAC and AIFF fixtures and resamples interleaved float32 PCM deterministically', () => {
    for (const ext of ['flac', 'aiff']) {
      const raw = new Uint8Array(readFileSync(`tests/setup/audio/tone.${ext}`))
      const ingested = ingestAudio(raw, false)
      const info = JSON.parse(ingested.info) as {
        sourceFormat: string
        channels: number
        frames: number
        converted: boolean
        digest: string
      }
      const wav = ingested.takeWav()
      expect(info.sourceFormat).toBe(ext)
      expect(info.channels).toBe(2)
      expect(info.frames).toBeGreaterThan(0)
      expect(info.converted).toBe(true)
      expect(wav.byteLength).toBe(44 + info.frames * 4)
      expect(info.digest).toMatch(/^[0-9a-f]{64}$/)
    }

    const interleaved = new Float32Array(441 * 2)
    for (let i = 0; i < 441; i++) {
      const s = 0.25 * Math.sin((2 * Math.PI * 440 * i) / 44_100)
      interleaved[i * 2] = s
      interleaved[i * 2 + 1] = -s
    }
    const resampled = resampleToCanonical(interleaved, 44_100, 2, false, 'mp3')
    const rInfo = JSON.parse(resampled.info) as { channels: number; frames: number; sourceFormat: string }
    const rWav = resampled.takeWav()
    expect(rInfo.sourceFormat).toBe('mp3')
    expect(rInfo.channels).toBe(2)
    expect(rInfo.frames).toBe(480)
    expect(rWav.byteLength).toBe(44 + 480 * 4)
  })

  it('peeks master digest, embeds backup evidence without re-encoding, and computes audio diffs', () => {
    const stripped = new Uint8Array(readFileSync('fixtures/masters/stripped.wav'))
    const aStpf = new Uint8Array(readFileSync('fixtures/masters/a.stpf'))
    const brief = new Uint8Array(readFileSync('fixtures/briefs/a.json'))
    const policy = new Uint8Array(readFileSync('fixtures/trust/policy.json'))
    const validators = new Uint8Array(readFileSync('fixtures/trust/validators.toml'))

    const imported = JSON.parse(importRecording(stripped)) as { digest: string }
    expect(peekEvidenceMasterDigest(aStpf)).toBe(imported.digest)

    const embedded = embedEvidence(stripped, aStpf)
    const verified = JSON.parse(review(embedded, undefined, brief, policy, validators)) as {
      report: { overall: string }
    }
    expect(verified.report.overall).toBe('pass')

    const same = JSON.parse(diffAudio(stripped, stripped)) as { kind: string; changedSamples: number }
    expect(same.kind).toBe('identical')
    expect(same.changedSamples).toBe(0)

    const gained = stripped.slice()
    const view = new DataView(gained.buffer, gained.byteOffset, gained.byteLength)
    const factor = 10 ** (0.5 / 20)
    for (let off = 44; off + 2 <= gained.byteLength; off += 2) {
      const s = view.getInt16(off, true)
      view.setInt16(off, Math.max(-32768, Math.min(32767, Math.round(s * factor))), true)
    }
    const diff = JSON.parse(diffAudio(stripped, gained)) as { kind: string; estimatedGainDb: number }
    expect(diff.kind).toBe('uniform_gain')
    expect(Math.abs(diff.estimatedGainDb - 0.5)).toBeLessThan(0.1)
  })

  it('computes rendition digest and reviews rendition manifests fail-closed', () => {
    const aWav = new Uint8Array(readFileSync('fixtures/orbit/masters/a.wav'))
    const stripped = new Uint8Array(readFileSync('fixtures/orbit/masters/stripped.wav'))
    const aStpf = new Uint8Array(readFileSync('fixtures/orbit/masters/a.stpf'))
    const brief = new Uint8Array(readFileSync('fixtures/orbit/briefs/a.json'))
    const policy = new Uint8Array(readFileSync('fixtures/orbit/trust/policy.json'))
    const validators = new Uint8Array(readFileSync('fixtures/trust/validators.toml'))

    const baseline = JSON.parse(review(aWav, undefined, brief, policy, validators)) as {
      report: { context: { masterDigest: string; editionDigest: string } }
    }
    const rendition = {
      schema: 'stemproof/rendition/1',
      parentEditionDigest: baseline.report.context.editionDigest,
      parentMasterDigest: baseline.report.context.masterDigest,
      editor: '00'.repeat(32),
      delivery: {
        digest: sha256Hex('StemProof/v1/rendition-file\0', stripped),
        sizeBytes: stripped.byteLength,
        container: 'wav',
        codec: 'pcm',
        sampleRate: 48_000,
        channels: 2,
        frames: 720_000,
      },
      transform: {
        kind: 'lossless_transcode',
        gainMillibels: 0,
        headTrimFrames: 0,
        tailTrimFrames: 0,
      },
      signature: '00'.repeat(64),
    }
    const rendBytes = new TextEncoder().encode(JSON.stringify(rendition))
    expect(renditionDigest(rendBytes).byteLength).toBe(32)

    const checked = JSON.parse(
      reviewRendition(stripped, aStpf, rendBytes, brief, policy, validators),
    ) as { report: { overall: string; findings: Array<{ reason: string }> } }
    expect(checked.report.overall).toBe('fail')
    expect(checked.report.findings.some((f) => f.reason === 'BAD_RENDITION_SIGNATURE')).toBe(true)
    expect(checked.report.findings.some((f) => f.reason === 'PCM_MATCH')).toBe(false)
  })
})
