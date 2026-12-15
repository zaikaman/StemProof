import { initSync, renderMix } from '@stemproof/generated/stemproof.js'
import wasm from '@stemproof/generated/stemproof_bg.wasm?url&inline'

initSync({ module: Uint8Array.from(atob(wasm.slice(wasm.indexOf(',') + 1)), (c) => c.charCodeAt(0)) })
let sources: Uint8Array[] = []
self.onmessage = ({ data }) => {
  if (data.sources) {
    sources = data.sources
    return
  }
  const { revision, recipe } = data
  try {
    const mix = renderMix(recipe, sources[0]!, sources[1]!, sources[2]!)
    const info = JSON.parse(mix.info)
    const pcm = mix.takePcm()
    self.postMessage({ ...info, revision, pcm }, { transfer: [pcm.buffer] })
  } catch {
    self.postMessage({ revision, error: 'Cannot render this arrangement. Check all three recordings.' })
  }
}
