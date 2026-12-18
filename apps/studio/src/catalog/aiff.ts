import { RATE, MAX_FRAMES } from '../timeline/units'

// Chromium does not decode AIFF. Read signed big-endian PCM, including padded
// chunks and nonzero SSND offsets, then use the same offline downmix as WAV.
export function decodeAiff(bytes: Uint8Array, context: OfflineAudioContext) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  const invalid = () => Error('Choose an uncompressed PCM AIFF recording.')
  if (tag(0) !== 'FORM' || tag(8) !== 'AIFF' || view.getUint32(4) !== bytes.length - 8) throw invalid()
  let info = 0, start = 0, end = 0
  for (let p = 12; p < bytes.length;) {
    const length = view.getUint32(p + 4)
    const next = p + 8 + length
    if (next > bytes.length) throw invalid()
    if (tag(p) === 'COMM') {
      if (info || length < 18) throw invalid()
      info = p + 8
    } else if (tag(p) === 'SSND') {
      if (start || length < 8) throw invalid()
      start = p + 16 + view.getUint32(p + 8)
      end = next
    }
    p = next + (length & 1)
  }
  if (!info || !start) throw invalid()
  const channels = view.getUint16(info)
  const frames = view.getUint32(info + 2)
  const width = view.getUint16(info + 6) / 8
  const rate = Number(view.getBigUint64(info + 10)) * 2 ** (view.getUint16(info + 8) - 16383 - 63)
  if (![1, 2, 3, 4].includes(width) || !channels || channels > 8 || !frames ||
      !Number.isInteger(rate) || rate < 8000 || rate > 192000 || start + frames * channels * width > end)
    throw invalid()
  if (frames / rate > MAX_FRAMES / RATE) throw Error('Choose a recording up to 120 seconds.')
  const buffer = context.createBuffer(channels, frames, rate)
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch)
    let p = start + ch * width
    for (let i = 0; i < frames; i++, p += channels * width) {
      let value = view.getInt8(p)
      for (let j = 1; j < width; j++) value = value * 256 + bytes[p + j]!
      data[i] = value / 2 ** (width * 8 - 1)
    }
  }
  return buffer
}
