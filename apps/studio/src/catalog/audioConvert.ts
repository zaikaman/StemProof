import { importMono, monoWav, BindingError } from '@stemproof/generated/stemproof.js'
import { levels } from '../audio/levels'
import { MAX_FRAMES, RATE } from '../timeline/units'
import { decodeAiff } from './aiff'

export const formats = '.wav,.flac,.aiff,.aif,.mp3,.ogg'

function result(wavBytes: Uint8Array<ArrayBuffer>, converted: boolean) {
  const { digest, frames, offset } = JSON.parse(importMono(wavBytes))
  const pcm = new Int16Array(wavBytes.buffer, wavBytes.byteOffset + offset, frames)
  return {
    wavBytes, pcmDigest: String(digest), frames: Number(frames), converted, pcm,
    summary: converted ? 'Converted to mono PCM16' : 'Original PCM preserved',
    ...levels(pcm),
  }
}

export async function normalize(file: File) {
  const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
  if (!formats.split(',').includes(extension)) throw Error('Choose a WAV, FLAC, AIFF, MP3 or OGG file.')
  if (!file.size || file.size > 128 * 1024 * 1024) throw Error('Choose a nonempty recording up to 128 MiB.')
  const input = new Uint8Array(await file.arrayBuffer())
  const durationError = 'Choose a recording up to 120 seconds.'
  if (extension === '.wav') {
    try {
      return result(input, false)
    } catch (e) {
      if (!(e instanceof BindingError)) throw e
      const code = e.code
      e.free()
      if (code === 'PCM_LENGTH') throw Error(durationError)
    }
  }
  const decoder = new OfflineAudioContext(1, 1, RATE)
  const decoded = extension === '.aiff' || extension === '.aif'
    ? decodeAiff(input, decoder)
    : await decoder.decodeAudioData(input.buffer)
  const frames = Math.round(decoded.duration * RATE)
  if (frames > MAX_FRAMES) throw Error(durationError)
  const ctx = new OfflineAudioContext(1, frames, RATE)
  const source = ctx.createBufferSource()
  source.buffer = decoded
  source.connect(ctx.destination)
  source.start()
  const samples = (await ctx.startRendering()).getChannelData(0)
  const pcm = new Uint8Array(frames * 2)
  const view = new DataView(pcm.buffer)
  for (let i = 0; i < frames; i++)
    view.setInt16(2 * i, Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32768))), true)
  return result(new Uint8Array(monoWav(pcm)), true)
}
