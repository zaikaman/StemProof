/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const bytes = readFileSync('generated/stemproof_bg.wasm')
const originalFetch = globalThis.fetch
const originalStreaming = WebAssembly.compileStreaming

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  globalThis.fetch = originalFetch
  Object.defineProperty(WebAssembly, 'compileStreaming', { value: originalStreaming, configurable: true, writable: true })
  vi.restoreAllMocks()
})

function fetchReturning(response: Response) {
  const fake = vi.fn(async () => response)
  globalThis.fetch = fake as unknown as typeof fetch
  return fake
}

test('rejects HTTP errors and retries with a later load', async () => {
  const { loadWasmModule } = await import('./wasmSite')
  fetchReturning(new Response('missing', { status: 404 }))
  await expect(loadWasmModule()).rejects.toThrow('Unable to fetch WASM module')

  fetchReturning(new Response(bytes, { status: 200, headers: { 'content-type': 'application/wasm' } }))
  const module = await loadWasmModule()
  expect(module).toBeInstanceOf(WebAssembly.Module)
})

test('compiles streaming responses and caches the module', async () => {
  const { loadWasmModule } = await import('./wasmSite')
  const fake = fetchReturning(new Response(bytes, { status: 200, headers: { 'content-type': 'application/wasm' } }))
  const first = await loadWasmModule()
  expect(first).toBeInstanceOf(WebAssembly.Module)
  expect(await loadWasmModule()).toBe(first)
  expect(fake).toHaveBeenCalledTimes(1)
})

test('compiles the response buffer when streaming is unavailable or content type differs', async () => {
  const { loadWasmModule } = await import('./wasmSite')
  const compile = vi.spyOn(WebAssembly, 'compile')
  fetchReturning(new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream' } }))
  const module = await loadWasmModule()
  expect(module).toBeInstanceOf(WebAssembly.Module)
  expect(compile).toHaveBeenCalledTimes(1)

  vi.resetModules()
  Object.defineProperty(WebAssembly, 'compileStreaming', { value: undefined, configurable: true, writable: true })
  const fallback = await import('./wasmSite')
  fetchReturning(new Response(bytes, { status: 200 }))
  expect(await fallback.loadWasmModule()).toBeInstanceOf(WebAssembly.Module)
})
