import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  features: vi.fn((_pcm: Float32Array) => new Float32Array(1001 * 64)),
  valid: vi.fn((_vector: unknown) => true),
  run: vi.fn(),
}))

vi.mock('./clap.ts', () => ({
  features: controls.features,
  valid: controls.valid,
  checksum: 'd70f3cd73c53e71885e168c396398a9eac29fd7d990ca807578de20752e3696f',
}))
vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: { numThreads: 1, wasmBinary: undefined } },
  InferenceSession: {
    create: vi.fn(async () => ({ run: controls.run })),
  },
  Tensor: class Tensor {
    constructor(public type: string, public data: Float32Array, public dims: number[]) {}
  },
}))

import { encoder, verify } from './encoder'

afterEach(() => vi.restoreAllMocks())

const wasmDigest = '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'
const modelDigest = 'd70f3cd73c53e71885e168c396398a9eac29fd7d990ca807578de20752e3696f'

function digestBytes(hex: string) {
  return Uint8Array.from(hex.match(/../g)!, (value) => parseInt(value, 16))
}

test('verify checks the SHA-256 digest of model assets', async () => {
  const bytes = new Uint8Array([1, 2, 3]).buffer
  vi.stubGlobal('crypto', {
    subtle: { digest: vi.fn(async () => digestBytes(wasmDigest)) },
  })
  expect(await verify(bytes, wasmDigest)).toBe(bytes)
  await expect(verify(bytes, '0'.repeat(64))).rejects.toThrow('Unexpected model asset')
})

test('encoder normalizes embeddings and rejects invalid vectors', async () => {
  const wasm = new Uint8Array([1]).buffer
  const model = new Uint8Array([2]).buffer
  vi.stubGlobal('crypto', {
    subtle: {
      digest: vi.fn(async (_algorithm: string, input: ArrayBuffer) =>
        input === wasm ? digestBytes(wasmDigest) : digestBytes(modelDigest)),
    },
  })
  controls.features.mockReturnValue(new Float32Array(1001 * 64))
  controls.valid.mockReturnValue(true)
  controls.run.mockResolvedValueOnce({ embedding: { data: Float32Array.from([3, 4, ...new Array(510).fill(0)]) } })
  const encode = await encoder(model, wasm)
  const result = await encode(new Float32Array([0.5]))
  expect(result).toHaveLength(512)
  expect(result[0]).toBeCloseTo(0.6)
  expect(result[1]).toBeCloseTo(0.8)
  expect(controls.run).toHaveBeenCalledWith({ input_features: expect.anything() })

  controls.valid.mockReturnValueOnce(false)
  controls.run.mockResolvedValueOnce({ embedding: { data: Float32Array.from(new Array(512).fill(0)) } })
  await expect(encode(new Float32Array([0.5]))).rejects.toThrow('Invalid embedding')

  controls.features.mockImplementationOnce(() => {
    throw Error('Choose nonempty audio.')
  })
  await expect(encode(new Float32Array())).rejects.toThrow('Choose nonempty audio')
})
