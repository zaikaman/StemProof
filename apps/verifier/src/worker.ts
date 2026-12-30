import { initSync, peekEvidenceMasterDigest, review } from '@stemproof/generated/stemproof.js'
import type { Review } from './types'
import { samples, type AudioData } from './files'

export interface Request {
  wav: Uint8Array
  backup: Uint8Array | undefined
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
  wasmModule?: WebAssembly.Module | undefined
}
export interface PeekRequest {
  kind: 'peek'
  header: Uint8Array
  wasmModule?: WebAssembly.Module | undefined
}
export interface Result extends Review { audio: AudioData | undefined }
export type Reply =
  | { result: Result }
  | { masterDigest: string | null }
  | { error: 'INIT_FAILED' | 'REVIEW_FAILED' }

let initialized = false

self.onmessage = ({ data }: MessageEvent<Request | PeekRequest>) => {
  let error: 'INIT_FAILED' | 'REVIEW_FAILED' = 'INIT_FAILED'
  try {
    if (!initialized) {
      if (!data.wasmModule) throw new Error('Missing WASM module')
      initSync({ module: data.wasmModule })
      initialized = true
    }
    error = 'REVIEW_FAILED'
    if ('kind' in data) {
      let masterDigest: string | null = null
      try {
        masterDigest = peekEvidenceMasterDigest(data.header)
      } catch {
        masterDigest = null
      }
      self.postMessage({ masterDigest } satisfies Reply)
      return
    }
    const { wav, backup, brief, policy, validators } = data
    const verified: Review = JSON.parse(review(wav, backup, brief, policy, validators))
    // Multitrack reports omit the private manifest. Use the checkout from
    // the very policy WASM matched to the certified settlement.
    if (!verified.manifest && verified.report.findings.some(f =>
      f.check === 'settlement' && f.status === 'pass' && f.reason === 'TRANSFERS_MATCH')) {
      verified.verifiedCheckout = JSON.parse(new TextDecoder().decode(policy)).checkout
    }
    const playable = verified.report.findings.some(f =>
      f.check === 'structure' && (f.status === 'pass' || f.reason === 'EVIDENCE_MISSING'))
    const sourceError = verified.report.findings.some(f => f.reason === 'SOURCE_MISMATCH')
    const audio = playable ? samples(wav, backup, !!verified.manifest && !sourceError) : undefined
    const transfer = audio ? [audio.master.buffer, ...audio.stems.map(s => s.buffer)] : []
    self.postMessage({ result: { ...verified, audio } } satisfies Reply, { transfer })
  } catch {
    self.postMessage({ error } satisfies Reply)
  }
}
