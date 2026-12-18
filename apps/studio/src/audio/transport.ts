import { previewBuffer } from './preview'
import { RATE, clamp } from '../timeline/units'

export function transport(update: (frame: number, playing: boolean) => void, fail: () => void) {
  let context: AudioContext | undefined, node: AudioBufferSourceNode | undefined
  let monitor: GainNode | undefined,
    volume = 1
  let pcm: Uint8Array | undefined, buffer: AudioBuffer | undefined
  let looping = false
  let start = 0,
    offset = 0,
    raf = 0,
    generation = 0
  const length = () => (pcm ? pcm.length / 4 : 0)
  function frame() {
    if (!node || !context) return offset
    const elapsed = Math.round(offset + (context.currentTime - start) * RATE)
    return looping ? elapsed % length() : clamp(elapsed, 0, length())
  }
  function tick() {
    update(frame(), true)
    raf = requestAnimationFrame(tick)
  }
  function pause() {
    generation++
    offset = frame()
    cancelAnimationFrame(raf)
    if (node) {
      node.onended = null
      node.stop()
      node.disconnect()
      node = undefined
    }
    update(offset, false)
  }
  function device() {
    pause()
    fail()
  }
  function startNode() {
    if (!context || !pcm || node || context.state !== 'running') return
    if (offset >= length()) offset = 0
    buffer ??= previewBuffer(context, pcm)
    const next = context.createBufferSource()
    next.buffer = buffer
    next.loop = looping
    if (!monitor) {
      monitor = context.createGain()
      monitor.gain.value = volume
      monitor.connect(context.destination)
    }
    next.connect(monitor)
    next.onended = () => {
      if (node === next) {
        pause()
        offset = length()
        update(offset, false)
      }
    }
    start = context.currentTime
    next.start(start, offset / RATE)
    node = next
    tick()
  }
  async function play() {
    if (!pcm || node) return
    const request = ++generation
    try {
      if (!context) {
        context = new AudioContext()
        context.onstatechange = () => {
          if (node && context?.state !== 'running') pause()
        }
        navigator.mediaDevices?.addEventListener('devicechange', device)
        window.addEventListener('pagehide', pause)
      }
      if (context.state !== 'running') await context.resume()
      if (request === generation) startNode()
    } catch {
      if (request === generation) device()
    }
  }
  return {
    play,
    volume(value: number) {
      volume = Math.max(0, Math.min(1, value))
      if (context && monitor) monitor.gain.setTargetAtTime(volume, context.currentTime, 0.01)
    },
    pause,
    loop(enabled: boolean) {
      if (node && context) {
        offset = frame()
        start = context.currentTime
        node.loop = enabled
      }
      looping = enabled
    },
    seek(value: number) {
      const resume = !!node
      pause()
      offset = clamp(value, 0, length())
      if (resume && offset < length()) startNode()
      else update(offset, false)
    },
    replace(bytes: Uint8Array | undefined) {
      pause()
      buffer = undefined
      pcm = bytes
      if (pcm) {
        offset = Math.min(offset, length())
        update(offset, false)
      }
    },
    close() {
      pause()
      pcm = buffer = undefined
      window.removeEventListener('pagehide', pause)
      navigator.mediaDevices?.removeEventListener('devicechange', device)
      if (context) {
        context.onstatechange = null
        void context.close()
        monitor?.disconnect()
        monitor = undefined
        context = undefined
      }
    },
  }
}
