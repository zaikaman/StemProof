import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { encoder } from './encoder'
import { checksum, processing, revision, similarity } from './clap'
const api = '/api/v3/supervisor/'
async function asset(url: string) {
  const cache = await caches.open('stemproof-clap-' + revision).catch(() => null)
  const cached = await cache?.match(url)
  if (cached) return cached.arrayBuffer()
  const res = await fetch(url, { redirect: 'error', credentials: 'omit' })
  if (!res.ok) throw Error()
  await cache?.put(url, res.clone()).catch(() => {})
  return res.arrayBuffer()
}
self.onmessage = async ({ data }) => {
  try {
    const response = await fetch(api + 'vectors', { credentials: 'omit', redirect: 'error', cache: 'no-store' })
    if (!response.ok) throw Error()
    const catalog = await response.json()
    if (catalog.revision !== revision || catalog.processing !== processing || !catalog.rows.length) throw Error()
    const encode = await encoder(await asset(api + 'encoder/' + checksum), await asset(wasm))
    const query = await encode(data)
    const scores = catalog.rows.map((r: { id: string; embedding: number[] }) => [
      r.id,
      similarity(query, r.embedding),
    ])
    self.postMessage({ scores })
  } catch {
    await caches.delete('stemproof-clap-' + revision).catch(() => {})
    self.postMessage({ error: true })
  }
}
