import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import { features, valid, checksum } from './clap.ts'

export async function verify(bytes: ArrayBuffer, digest: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('') !== digest)
    throw Error('Unexpected model asset.')
  return bytes
}
export async function encoder(model: ArrayBuffer, wasm: ArrayBuffer) {
  env.wasm.numThreads = 1
  env.wasm.wasmBinary = await verify(wasm, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d')
  const session = await InferenceSession.create(await verify(model, checksum), { executionProviders: ['wasm'] })
  return async (pcm: Float32Array) => {
    const result = await session.run({ input_features: new Tensor('float32', features(pcm), [1, 1, 1001, 64]) })
    const values = Array.from(result.embedding!.data as Float32Array)
    const norm = Math.hypot(...values)
    const vector = values.map((v) => v / norm)
    if (!valid(vector)) throw Error('Invalid embedding.')
    return vector
  }
}
