import { importRecording } from '../../../generated/stemproof.js'
import { renderPreview } from './renderPreview.ts'

export function synthesizePreviewWav(original: Uint8Array): Uint8Array<ArrayBuffer> {
  return renderPreview(original, JSON.parse(importRecording(original)))
}
