import { afterEach, expect, test, vi } from 'vitest'
import { loadWasmModule } from './wasmOffline'

afterEach(() => {
  vi.restoreAllMocks()
})

test('loads the inline WASM module once and retries after a failure', async () => {
  const compile = vi.spyOn(WebAssembly, 'compile')
  compile.mockRejectedValueOnce(new Error('compile failed'))
  await expect(loadWasmModule()).rejects.toThrow('compile failed')
  expect(compile).toHaveBeenCalledTimes(1)

  const module = await loadWasmModule()
  expect(module).toBeInstanceOf(WebAssembly.Module)
  expect(compile).toHaveBeenCalledTimes(2)
  expect(await loadWasmModule()).toBe(module)
  expect(compile).toHaveBeenCalledTimes(2)
})
