import { initSync } from '@stemproof/generated/stemproof.js'
import { checkVector } from '../../../sdk/vectors'
import type { VectorName } from '../../../sdk'

self.onmessage = ({ data }: MessageEvent<{ module: WebAssembly.Module; selected: VectorName }>) => {
  initSync({ module: data.module })
  self.postMessage(checkVector(data.selected))
}
