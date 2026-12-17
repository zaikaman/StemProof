import { initSync, renderMix } from '@stemproof/generated/stemproof.js'

let initialized = false
let sources: Uint8Array[] = []
self.onmessage = ({ data }) => {
  if (data.wasmModule && !initialized) {
    initSync({ module: data.wasmModule })
    initialized = true
  }
  if (data.sources) {
    sources = data.sources
    return
  }
  const { revision, recipe } = data
  try {
    if (!initialized) throw new Error('WASM not initialized')
    const mix = renderMix(recipe, sources[0]!, sources[1]!, sources[2]!)
    const info = JSON.parse(mix.info)
    const pcm = mix.takePcm()
    self.postMessage({ ...info, revision, pcm }, { transfer: [pcm.buffer] })
  } catch {
    self.postMessage({ revision, error: 'Cannot render this arrangement. Check all three recordings.' })
  }
}
