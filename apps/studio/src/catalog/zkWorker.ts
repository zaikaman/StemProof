import type { Input } from '../../../../circuits/private-terms/prove'
import wasmUrl from '../../../../circuits/private-terms/compliance.wasm?url'
import keyUrl from '../../../../circuits/private-terms/plonk/compliance.zkey?url'
import { generateProof } from './zkProver'

self.onmessage = ({ data }: MessageEvent<Input>) =>
  generateProof(
    data,
    fetch(wasmUrl, { redirect: 'error' }),
    fetch(keyUrl, { redirect: 'error' }),
    (update) => self.postMessage(update),
  )
