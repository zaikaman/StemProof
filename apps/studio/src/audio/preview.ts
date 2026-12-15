import { RATE } from '../timeline/units'

export function previewBuffer(context: AudioContext, pcm: Uint8Array) {
  if (!pcm.length || pcm.length % 4 || pcm.length > RATE * 30 * 4) throw Error('Invalid stereo preview.')
  const buffer = context.createBuffer(2, pcm.length / 4, RATE)
  const bytes = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let i = 0; i < samples.length; i++) samples[i] = bytes.getInt16(4 * i + channel * 2, true) / 32768
  }
  return buffer
}
