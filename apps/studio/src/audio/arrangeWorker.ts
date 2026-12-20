import { initSync, renderArrangement } from '@stemproof/generated/stemproof.js'

self.onmessage = async ({data}) => {
  try {
    initSync({ module: data.module })
    const wav = renderArrangement(data.recipe, data.packed)
    self.postMessage({wav}, {transfer: [wav.buffer]})
  } catch {
    self.postMessage({error:'Check clip lengths, overlaps and source references before rendering.'})
  }
}
