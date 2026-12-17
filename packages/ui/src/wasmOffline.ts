import wasmDataUrl from '@stemproof/generated/stemproof_bg.wasm?url&inline'

let cachedModule: Promise<WebAssembly.Module> | undefined

function decodeBase64DataUrl(url: string): Uint8Array<ArrayBuffer> {
  const binary = atob(url.slice(url.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Decode and compile the inline StemProof WebAssembly module once per page session. */
export function loadWasmModule(): Promise<WebAssembly.Module> {
  if (!cachedModule) {
    cachedModule = WebAssembly.compile(decodeBase64DataUrl(wasmDataUrl)).catch((error) => {
      cachedModule = undefined
      throw error
    })
  }
  return cachedModule
}
