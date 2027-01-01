import {
  initSync,
  peekContainer,
  peekEvidenceMasterDigest,
  review,
  reviewBatch,
  Sha256Hasher,
} from '@stemproof/generated/stemproof.js'
import type { Review } from './types'
import { samples, wavFrames, type AudioData } from './files'

export interface BackupMeta {
  masterDigest: string | null
  sha256: string
}
export interface Request {
  wav: Uint8Array
  backup: Uint8Array | undefined
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
  includeAudio?: boolean
  wasmModule?: WebAssembly.Module | undefined
}
export interface BatchRequest {
  kind: 'batch'
  wav: Uint8Array
  backup: Uint8Array | undefined
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
  hasBackups: boolean
  withBackupMeta?: boolean
  wasmModule?: WebAssembly.Module | undefined
}
export interface PeekRequest {
  kind: 'peek'
  header: Uint8Array
  wasmModule?: WebAssembly.Module | undefined
}
export interface HashInitRequest {
  kind: 'hash-init'
  wasmModule?: WebAssembly.Module | undefined
}
export interface HashUpdateRequest {
  kind: 'hash-update'
  chunk: Uint8Array
}
export interface HashFinishRequest {
  kind: 'hash-finish'
}
export interface Result extends Review {
  audio: AudioData | undefined
  frames?: number | undefined
  backupMeta?: BackupMeta | undefined
}
export type Reply =
  | { result: Result }
  | { masterDigest: string | null }
  | { hashAck: true }
  | { sha256: string }
  | { needsBackup: { masterDigest: string; frames: number }; wav: Uint8Array }
  | { error: 'INIT_FAILED' | 'REVIEW_FAILED' }

let initialized = false
let hasher: Sha256Hasher | undefined

self.onmessage = ({ data }: MessageEvent<Request | BatchRequest | PeekRequest | HashInitRequest | HashUpdateRequest | HashFinishRequest>) => {
  let error: 'INIT_FAILED' | 'REVIEW_FAILED' = 'INIT_FAILED'
  try {
    if (!initialized) {
      if (!('wasmModule' in data) || !data.wasmModule) throw new Error('Missing WASM module')
      initSync({ module: data.wasmModule })
      initialized = true
    }
    error = 'REVIEW_FAILED'
    if ('kind' in data && data.kind === 'peek') {
      let masterDigest: string | null = null
      try {
        masterDigest = peekEvidenceMasterDigest(data.header)
      } catch {
        masterDigest = null
      }
      self.postMessage({ masterDigest } satisfies Reply)
      return
    }
    if ('kind' in data && data.kind === 'hash-init') {
      hasher?.free()
      hasher = new Sha256Hasher()
      self.postMessage({ hashAck: true } satisfies Reply)
      return
    }
    if ('kind' in data && data.kind === 'hash-update') {
      if (!hasher) throw new Error('Hasher not initialized')
      hasher.update(data.chunk)
      self.postMessage({ hashAck: true } satisfies Reply)
      return
    }
    if ('kind' in data && data.kind === 'hash-finish') {
      if (!hasher) throw new Error('Hasher not initialized')
      const active = hasher
      hasher = undefined
      const sha256 = active.finish()
      self.postMessage({ sha256 } satisfies Reply)
      return
    }
    let peekedFrames: number | undefined
    if ('kind' in data && data.kind === 'batch' && !data.backup && data.hasBackups) {
      try {
        const info = JSON.parse(peekContainer(data.wav)) as {
          hasEvidence: boolean
          masterDigest: string
          frames: number
        }
        peekedFrames = info.frames
        if (!info.hasEvidence) {
          self.postMessage(
            { needsBackup: { masterDigest: info.masterDigest, frames: info.frames }, wav: data.wav } satisfies Reply,
            { transfer: [data.wav.buffer] },
          )
          return
        }
      } catch {
        // Malformed container; fall through to review() for standard Rust findings.
      }
    }
    const { wav, backup, brief, policy, validators } = data
    const includeAudio = !('kind' in data) && data.includeAudio !== false
    const isBatch = 'kind' in data && data.kind === 'batch'
    const raw = isBatch
      ? reviewBatch(wav, backup, brief, policy, validators, Boolean(data.withBackupMeta && backup))
      : review(wav, backup, brief, policy, validators)
    const parsed = JSON.parse(raw) as Review & { backupMeta?: BackupMeta | null }
    const verified: Review = { report: parsed.report, manifest: parsed.manifest }
    const backupMeta = parsed.backupMeta ?? undefined
    // Multitrack reports omit the private manifest. Use the checkout from
    // the very policy WASM matched to the certified settlement.
    if (!verified.manifest && verified.report.findings.some(f =>
      f.check === 'settlement' && f.status === 'pass' && f.reason === 'TRANSFERS_MATCH')) {
      verified.verifiedCheckout = JSON.parse(new TextDecoder().decode(policy)).checkout
    }
    const playable = verified.report.findings.some(f =>
      f.check === 'structure' && (f.status === 'pass' || f.reason === 'EVIDENCE_MISSING'))
    const sourceError = verified.report.findings.some(f => f.reason === 'SOURCE_MISMATCH')
    const audio = includeAudio && playable ? samples(wav, backup, !!verified.manifest && !sourceError) : undefined
    let frames = audio ? audio.master.length / 2 : peekedFrames
    if (frames === undefined && playable) {
      const wf = wavFrames(wav)
      if (wf > 0) frames = wf
      else if (wav[0] === 0x66) {
        try {
          frames = (JSON.parse(peekContainer(wav)) as { frames: number }).frames
        } catch {
          frames = 0
        }
      } else {
        frames = 0
      }
    }
    const transfer = audio
      ? [...new Set([audio.master.buffer, ...audio.stems.map(s => s.buffer)])]
      : []
    self.postMessage({ result: { ...verified, audio, frames, backupMeta } } satisfies Reply, { transfer })
  } catch {
    self.postMessage({ error } satisfies Reply)
  }
}
