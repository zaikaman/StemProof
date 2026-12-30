import index from '../../../../fixtures/orbit/index.json'
import deployment from '../../../../fixtures/trust/v4-deployment.json'
import orderA from '../../../../fixtures/orbit/receipts/a/order.json'
import orderB from '../../../../fixtures/orbit/receipts/b/order.json'

export const demoBase = new URL(
  document.querySelector('meta[name="stemproof-root"]') ? '../' : './',
  document.baseURI,
)
export const epoch = deployment.profile
export const orders = [orderA, orderB]
const entries = [...index.files, ...index.artifacts]
export const parts = index.files.filter(
  (file) => file.slot !== null && !('catalog' in file && file.catalog),
)

type CheckedResult = { file: Blob; pcm: Int16Array | undefined }
const fileCache = new Map<string, Promise<CheckedResult>>()

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function loadImportMono() {
  const [{ initSync, importMono }, { loadWasmModule }] = await Promise.all([
    import('@stemproof/generated/stemproof.js'),
    import('@stemproof/wasm-source'),
  ])
  initSync({ module: await loadWasmModule() })
  return importMono
}

async function fetchAndVerifyFile(path: string): Promise<CheckedResult> {
  const entry = entries.find((e) => e.path === path)
  if (!entry) throw Error('Unknown demo file.')
  const response = await fetch(new URL('examples/' + path, demoBase), {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok || !response.body) throw Error('Demo file unavailable.')
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > 40 * 1024 * 1024) {
      await reader.cancel()
      throw Error('Oversize demo file.')
    }
    chunks.push(value)
  }
  const file = new Blob(chunks, { type: path.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream' })
  const data = await file.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== entry.sha256)
    throw Error('Demo checksum mismatch.')
  const slot = parts.find((p) => p.path === path)?.slot
  const catalogAudio = 'catalog' in entry && entry.catalog
  let pcm: Int16Array | undefined
  if (slot != null || catalogAudio) {
    const importMono = await loadImportMono()
    const source = JSON.parse(importMono(new Uint8Array(data)))
    if (
      slot != null &&
      !orders.every(
        (o) =>
          o.purchase.items[slot]?.source === source.digest && o.purchase.checkout === deployment.checkout,
      )
    )
      throw Error('Recording does not match both purchases.')
    pcm = new Int16Array(data, source.offset, source.frames)
  }
  return { file, pcm }
}

export async function checkedFile(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  let pending = fileCache.get(path)
  if (!pending) {
    pending = fetchAndVerifyFile(path).catch((error) => {
      fileCache.delete(path)
      throw error
    })
    fileCache.set(path, pending)
  }
  return raceAbort(pending, signal)
}

async function loadExampleFiles<const T extends readonly string[]>(paths: T, signal: AbortSignal) {
  return Promise.all(
    paths.map(async (path) => new File([(await checkedFile(path, signal)).file], path.split('/')[1]!)),
  )
}

export async function loadComparisonCore(signal: AbortSignal) {
  const files = await loadExampleFiles(
    [
      'masters/a.wav',
      'masters/b.wav',
      'briefs/a.json',
      'briefs/b.json',
      'trust/policy.json',
      'trust/validators.toml',
    ] as const,
    signal,
  )
  return {
    'wav-a': files[0]!,
    'wav-b': files[1]!,
    brief: files[2]!,
    alternate: files[3]!,
    policy: files[4]!,
    validators: files[5]!,
  }
}

export async function loadScenarioExtras(signal: AbortSignal) {
  const files = await loadExampleFiles(['masters/recut.wav', 'masters/stripped.wav'] as const, signal)
  return {
    recut: files[0]!,
    stripped: files[1]!,
  }
}

// Only the packaged Testnet comparison may supply its own trust inputs.
export async function loadComparison(signal: AbortSignal) {
  const [core, extras] = await Promise.all([loadComparisonCore(signal), loadScenarioExtras(signal)])
  return { ...core, ...extras }
}

export type { LiveCheckResult, LiveCheckStage, LiveCheckTransfer } from './liveCheck'

export async function runLiveTestnetCheck(
  options?: import('./liveCheck').LiveCheckOptions,
): Promise<import('./liveCheck').LiveCheckResult> {
  const { runLiveTestnetCheck: run } = await import('./liveCheck')
  return run(options)
}
