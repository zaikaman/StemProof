import { BindingError, importMono } from '@stemproof/generated/stemproof.js'

export interface MonoSource {
  digest: string
  frames: number
  pcm: Uint8Array<ArrayBuffer>
  file: File
  hasMetadata: boolean
}

// The offline and online paths both use Rust to validate the RIFF layout,
// format and frame count, then hash only the exact PCM region.
export async function importMonoFile(file: File, expectedDigest?: string): Promise<MonoSource> {
  if (file.size > 40 * 1024 * 1024) throw new Error('WAV exceeds the 40 MiB limit.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let result: { frames: number, offset: number, digest: string }
  try {
    result = JSON.parse(importMono(bytes))
  } catch (error) {
    if (error instanceof BindingError) {
      const code = error.code
      error.free()
      if (code === 'PCM_LENGTH') throw Error('Use 1 frame to 120 seconds of aligned mono PCM16 audio.')
      if (code !== 'BAD_FORMAT') throw Error('Damaged or unsupported WAV (' + code + '). Export a new mono PCM16 WAV at 48 kHz.')
    }
    throw new Error('Choose a valid mono PCM16 WAV at 48 kHz, up to 120 seconds.')
  }
  const { offset, frames, digest } = result
  if (expectedDigest !== undefined && digest !== expectedDigest) {
    throw new Error('This recording differs from the expected source fingerprint.')
  }
  return { digest, frames, pcm: bytes.subarray(offset, offset + frames * 2), file, hasMetadata: bytes.length !== 44 + frames * 2 }
}
