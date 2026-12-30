import {
  BindingError,
  importMono,
  ingestAudio,
  resampleToCanonical,
} from '@stemproof/generated/stemproof.js'
import { levels } from '../audio/levels'
import { MAX_FRAMES, RATE } from '../timeline/units'
import { decodeAiff } from './aiff'

export const formats = '.wav,.flac,.aiff,.aif,.mp3,.ogg,.opus,.m4a,.aac'

function buildResult(
  wavBytes: Uint8Array<ArrayBuffer>,
  converted: boolean,
  channels: number,
  digest: string,
  frames: number,
  offset: number,
) {
  const pcm = new Int16Array(wavBytes.buffer, wavBytes.byteOffset + offset, frames * channels)
  return {
    wavBytes,
    pcmDigest: digest,
    frames,
    channels,
    converted,
    pcm,
    summary: converted
      ? channels === 1
        ? 'Converted to mono PCM16'
        : 'Converted to stereo PCM16'
      : 'Original PCM preserved',
    ...levels(pcm),
  }
}

function resultFromMono(wavBytes: Uint8Array<ArrayBuffer>, converted: boolean) {
  const { digest, frames, offset } = JSON.parse(importMono(wavBytes))
  return buildResult(wavBytes, converted, 1, String(digest), Number(frames), Number(offset))
}

export async function normalize(file: File) {
  const dot = file.name.lastIndexOf('.')
  const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : ''
  if (!formats.split(',').includes(extension)) {
    throw Error('Choose a WAV, FLAC, AIFF, MP3, OGG, Opus, M4A or AAC file.')
  }
  if (!file.size || file.size > 128 * 1024 * 1024) {
    throw Error('Choose a nonempty recording up to 128 MiB.')
  }
  const input = new Uint8Array(await file.arrayBuffer())
  const durationError = 'Choose a recording up to 120 seconds.'

  // Pure-Rust canonical ingest: handles WAV (PCM 8/16/24/32, float 32/64, extensible),
  // FLAC (RFC 9639), and uncompressed AIFF deterministically while preserving mono/stereo.
  if (['.wav', '.flac', '.aiff', '.aif'].includes(extension)) {
    try {
      const ingested = ingestAudio(input, false)
      try {
        const info = JSON.parse(ingested.info) as {
          digest: string
          channels: number
          frames: number
          offset: number
          converted: boolean
        }
        const wavBytes = new Uint8Array(ingested.takeWav())
        return buildResult(
          wavBytes,
          info.converted,
          info.channels,
          info.digest,
          info.frames,
          info.offset,
        )
      } catch (e) {
        ingested.free()
        throw e
      }
    } catch (e) {
      if (e instanceof BindingError) {
        const code = e.code
        e.free()
        if (code === 'PCM_LENGTH') throw Error(durationError)
        if (extension === '.wav') {
          // Keep mono fallback for any browser-decodable non-standard WAV.
          try {
            return resultFromMono(input, false)
          } catch (inner) {
            if (inner instanceof BindingError) inner.free()
          }
        }
      } else {
        throw e
      }
    }
  }

  // Decode compressed/lossy formats (or exotic AIFF) with Web Audio, preserving channel count,
  // then run the deterministic Rust channel mixer, windowed-sinc resampler, and PCM16 quantizer.
  const decoder = new OfflineAudioContext(1, 1, RATE)
  const decoded =
    extension === '.aiff' || extension === '.aif'
      ? decodeAiff(input, decoder)
      : await decoder.decodeAudioData(input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength))
  if (decoded.duration > MAX_FRAMES / RATE) throw Error(durationError)
  const channels = decoded.numberOfChannels
  const inFrames = decoded.length
  const interleaved = new Float32Array(inFrames * channels)
  for (let ch = 0; ch < channels; ch++) {
    const plane = decoded.getChannelData(ch)
    for (let i = 0; i < inFrames; i++) {
      interleaved[i * channels + ch] = plane[i]!
    }
  }
  const sourceFormat = extension.replace(/^\./, '') || 'pcm'
  const resampled = resampleToCanonical(interleaved, decoded.sampleRate, channels, false, sourceFormat)
  try {
    const info = JSON.parse(resampled.info) as {
      digest: string
      channels: number
      frames: number
      offset: number
      converted: boolean
    }
    const wavBytes = new Uint8Array(resampled.takeWav())
    return buildResult(wavBytes, true, info.channels, info.digest, info.frames, info.offset)
  } catch (e) {
    resampled.free()
    throw e
  }
}
