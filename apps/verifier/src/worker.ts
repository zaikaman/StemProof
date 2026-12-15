import { initSync, review } from '@stemproof/generated/stemproof.js'
import wasm from '@stemproof/generated/stemproof_bg.wasm?url&inline'
import type { Review } from './types'
import { samples, type AudioData } from './files'

export interface Request {
  wav: Uint8Array
  backup: Uint8Array | undefined
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
}
export interface Result extends Review { audio: AudioData | undefined }
export type Reply = { result: Result } | { error: 'INIT_FAILED' | 'REVIEW_FAILED' }

self.onmessage = ({ data }: MessageEvent<Request>) => {
  let error: 'INIT_FAILED' | 'REVIEW_FAILED' = 'INIT_FAILED'
  try {
    // Avoid the large intermediate array of characters created by Array.from.
    const binary = atob(wasm.slice(wasm.indexOf(',') + 1))
    const module = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) module[i] = binary.charCodeAt(i)
    initSync({ module })
    error = 'REVIEW_FAILED'
    const { wav, backup, brief, policy, validators } = data
    const verified: Review = JSON.parse(review(wav, backup, brief, policy, validators))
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
