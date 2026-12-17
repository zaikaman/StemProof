import wasmUrl from '@stemproof/generated/stemproof_bg.wasm?url'

let cachedModule: Promise<WebAssembly.Module> | undefined

/** Load and compile the shared StemProof WebAssembly module once per page session. */
export function loadWasmModule(): Promise<WebAssembly.Module> {
  if (!cachedModule) {
    cachedModule = (async () => {
      const response = await fetch(wasmUrl)
      if (!response.ok) throw new Error('Unable to fetch WASM module')
      const type = response.headers.get('content-type') ?? ''
      if (typeof WebAssembly.compileStreaming === 'function' && type.includes('application/wasm')) {
        return await WebAssembly.compileStreaming(response)
      }
      return await WebAssembly.compile(await response.arrayBuffer())
    })().catch((error) => {
      cachedModule = undefined
      throw error
    })
  }
  return cachedModule
}
