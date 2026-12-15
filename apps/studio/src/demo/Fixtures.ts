import index from '../../../../fixtures/index.json'
import deployment from '../../../../fixtures/trust/deployment.json'
import { importMono } from '@stemproof/generated/stemproof.js'
import orderA from '../../../../fixtures/receipts/a/order.json'
import orderB from '../../../../fixtures/receipts/b/order.json'

export const demoBase = new URL(
  document.querySelector('meta[name="stemproof-root"]') ? '../' : './',
  document.baseURI,
)
export const epoch = deployment.profile
export const orders = [orderA, orderB]
const entries = [...index.files, ...index.artifacts]
export const parts = index.files.filter((file) => file.slot !== null)

export async function checkedFile(path: string, signal: AbortSignal) {
  const entry = entries.find((e) => e.path === path)
  if (!entry) throw Error('Unknown demo file.')
  const response = await fetch(new URL('examples/' + path, demoBase), {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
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
  let pcm: Int16Array | undefined
  if (slot != null) {
    const source = JSON.parse(importMono(new Uint8Array(data)))
    if (
      !orders.every(
        (o) =>
          o.purchase.items[slot]?.source === source.digest && o.purchase.checkout === deployment.checkout,
      )
    )
      throw Error('Recording does not match both purchases.')
    pcm = new Int16Array(data, source.offset, source.frames)
  }
  signal.throwIfAborted()
  return { file, pcm }
}

// Only the isolated historical comparison may supply its own trust inputs.
export async function loadComparison(signal: AbortSignal) {
  const paths = [
    'masters/a.wav',
    'masters/b.wav',
    'briefs/a.json',
    'briefs/b.json',
    'trust/policy.json',
    'trust/validators.toml',
  ]
  const files = await Promise.all(
    paths.map(async (path) => new File([(await checkedFile(path, signal)).file], path.split('/')[1]!)),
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

export const downloads = {
  Masters: [
    ['Master A', 'masters/a.wav'],
    ['Master B', 'masters/b.wav'],
  ],
  Briefs: [
    ['Brief A', 'briefs/a.json'],
    ['Brief B', 'briefs/b.json'],
  ],
  'Review files': [
    ['Sample policy', 'trust/policy.json'],
    ['Sample validators', 'trust/validators.toml'],
  ],
  'Separate proofs': [
    ['Proof A', 'receipts/a/proof.json'],
    ['Proof B', 'receipts/b/proof.json'],
  ],
  'Other versions': [
    ['Six-second recut', 'masters/recut.wav'],
    ['Listening WAV', 'masters/stripped.wav'],
    ['Backup', 'masters/a.stpf'],
  ],
} as const
