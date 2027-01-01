import wasmDataUrl from '@stemproof/generated/stemproof_bg.wasm?url&inline'

let cachedModule: Promise<WebAssembly.Module> | undefined

function decodeBase64DataUrl(url: string): Uint8Array<ArrayBuffer> {
  const start = url.indexOf(',') + 1
  const encodedLen = url.length - start
  const padding = url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0
  const outLen = Math.floor((encodedLen * 3) / 4) - padding
  const bytes = new Uint8Array(new ArrayBuffer(outLen))
  // Decode in 64 KiB (multiple of 4) chunks to avoid a multi-megabyte intermediate binary string.
  const CHUNK = 65536
  let outPos = 0
  for (let i = start; i < url.length; i += CHUNK) {
    const binary = atob(url.slice(i, Math.min(url.length, i + CHUNK)))
    for (let j = 0; j < binary.length; j++) bytes[outPos++] = binary.charCodeAt(j)
  }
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
