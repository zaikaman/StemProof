import { importMono, monoWav, BindingError } from '@stemproof/generated/stemproof.js'

export async function normalize(file: File) {
  if (!/\.wav$/i.test(file.name) || file.size > 128 * 1024 * 1024) throw Error('Choose a WAV up to 128 MiB.')
  const input = new Uint8Array(await file.arrayBuffer())
  function result(wavBytes: Uint8Array<ArrayBuffer>, converted: boolean, summary: string) {
    const { digest, frames, offset } = JSON.parse(importMono(wavBytes))
    return {
      wavBytes,
      pcmDigest: String(digest),
      frames: Number(frames),
      converted,
      summary,
      pcm: new Int16Array(wavBytes.buffer, wavBytes.byteOffset + offset, frames),
    }
  }
  try {
    return result(input, false, 'Original PCM preserved')
  } catch (e) {
    if (e instanceof BindingError) e.free()
  }
  if (
    String.fromCharCode(...input.slice(0, 4)) !== 'RIFF' ||
    String.fromCharCode(...input.slice(8, 12)) !== 'WAVE'
  )
    throw Error('Choose a RIFF WAV recording.')
  const decoder = new OfflineAudioContext(1, 1, 48000)
  const decoded = await decoder.decodeAudioData(input.buffer)
  const frames = Math.min(1440000, decoded.length)
  const ctx = new OfflineAudioContext(1, frames, 48000)
  const source = ctx.createBufferSource()
  source.buffer = decoded
  source.connect(ctx.destination)
  source.start()
  const samples = (await ctx.startRendering()).getChannelData(0)
  const pcm = new Uint8Array(frames * 2)
  const view = new DataView(pcm.buffer)
  samples.forEach((v, i) =>
    view.setInt16(2 * i, Math.max(-32768, Math.min(32767, Math.round(v * 32768))), true),
  )
  return result(
    new Uint8Array(monoWav(pcm)),
    true,
    'Converted to mono PCM16' + (decoded.length > frames ? ' · first 30 seconds' : ''),
  )
}
