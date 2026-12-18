import { initSync, renderMix } from '@stemproof/generated/stemproof.js'
import { peakOf } from './levels'

let memory: WebAssembly.Memory | undefined
let sources: Uint8Array[] = []
self.onmessage = ({ data }) => {
  if (data.wasmModule && !memory) {
    memory = initSync({ module: data.wasmModule }).memory
  }
  if (data.sources) {
    sources = data.sources
    return
  }
  const { revision, recipe } = data
  try {
    if (!memory) throw new Error('WASM not initialized')
    const started = performance.now()
    const mix = renderMix(recipe, sources[0]!, sources[1]!, sources[2]!)
    const info = JSON.parse(mix.info)
    const pcm = mix.takePcm()
    const peakDb = peakOf(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2))
    const renderMs = performance.now() - started
    self.postMessage({ ...info, revision, pcm, peakDb, renderMs, wasmBytes: memory.buffer.byteLength },
      { transfer: [pcm.buffer] })
  } catch {
    self.postMessage({ revision, error: 'Cannot render this arrangement. Check all three recordings.' })
  }
}
