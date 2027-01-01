import { useEffect, useRef, useState } from 'react'
import { loadWasmModule } from '@stemproof/wasm-source'
import ReviewWorker from './worker?worker&inline'
import type { BatchRequest, Reply, Request, Result } from './worker'
import { read, readWavForReview, sha256, type External, type Inputs, type Slot } from './files'

type Handoff = 'Producer-supplied' | 'Studio purchase'
export interface Preview {
  digest: string
  values: Record<string, unknown>
}
export type State = { loading: true } | { error: string } | { result: Result }
interface Session {
  previews: Partial<Record<External, Preview>>
  reviews: Partial<Record<Slot, State>>
  error?: string
}
const empty = (): Session => ({ previews: {}, reviews: {} })

interface WarmWorker {
  worker: Worker
  initialized: boolean
}

export type BatchOutcome =
  | { result: Result }
  | { needsBackup: { masterDigest: string; frames: number }; wav: Uint8Array }

function sendWorker<T>(
  request: Request | BatchRequest,
  signal: AbortSignal,
  getWorker: () => WarmWorker,
  dropWorker: () => void,
  accept: (reply: Reply) => T | undefined,
): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const entry = getWorker()
    const { worker } = entry
    let settled = false
    const timeout = setTimeout(() => finish('TIMEOUT'), 30_000)
    const cancel = () => finish('CANCELLED')
    function finish(reply: Reply | 'TIMEOUT' | 'CANCELLED' | 'WORKER_ERROR') {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      worker.onerror = null
      worker.onmessageerror = null
      worker.onmessage = null
      if (typeof reply !== 'string') {
        const accepted = accept(reply)
        if (accepted !== undefined) {
          entry.initialized = true
          resolve(accepted)
          return
        }
      }
      if (typeof reply === 'string' || ('error' in reply && reply.error === 'INIT_FAILED')) dropWorker()
      else entry.initialized = true
      reject(
        new Error(
          'Review stopped (' +
            (typeof reply === 'string' ? reply : 'error' in reply ? reply.error : 'UNEXPECTED_REPLY') +
            '). Select your file again.',
        ),
      )
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = () => finish('WORKER_ERROR')
    worker.onmessage = ({ data }: MessageEvent<Reply>) => finish(data)
    const send = async () => {
      let payload: Request | BatchRequest = request
      if (!entry.initialized) {
        const wasmModule = await loadWasmModule()
        if (settled || signal.aborted) return
        payload = { ...request, wasmModule }
      }
      worker.postMessage(
        payload,
        request.backup ? [request.wav.buffer, request.backup.buffer] : [request.wav.buffer],
      )
    }
    send().catch(() => finish('WORKER_ERROR'))
  })
}

export function verify(
  request: Request,
  signal: AbortSignal,
  getWorker: () => WarmWorker,
  dropWorker: () => void,
): Promise<Result> {
  return sendWorker(request, signal, getWorker, dropWorker, (reply) =>
    'result' in reply ? reply.result : undefined,
  )
}

export function verifyBatch(
  request: Omit<BatchRequest, 'kind'>,
  signal: AbortSignal,
  getWorker: () => WarmWorker,
  dropWorker: () => void,
): Promise<BatchOutcome> {
  return sendWorker({ kind: 'batch', ...request }, signal, getWorker, dropWorker, (reply) => {
    if ('result' in reply) return { result: reply.result }
    if ('needsBackup' in reply) return { needsBackup: reply.needsBackup, wav: reply.wav }
    return undefined
  })
}

async function preview(kind: External, bytes: Uint8Array<ArrayBuffer>): Promise<Preview> {
  // Display only. The worker always receives the exact original bytes.
  let values: Record<string, unknown> = {}
  if (kind !== 'validators') {
    try {
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      if ((kind === 'brief' && data?.schema === 'stemproof/brief/2') || data?.schema === 'stemproof/' + kind + '/1') values = data
    } catch {
      /* Report the Rust finding when the master is supplied. */
    }
  }
  return { values, digest: await sha256(bytes) }
}

export function useSession() {
  const run = useRef(0)
  const paused = useRef(false)
  const workerRef = useRef<WarmWorker | null>(null)
  const slotCacheRef = useRef<
    Partial<
      Record<
        Slot,
        {
          wav: File
          backup: File | undefined
          brief: File | undefined
          policy: File | undefined
          validators: File | undefined
          result: Result
        }
      >
    >
  >({})
  // Only an in-app handoff has a known source. A filename or a separate picker proves nothing.
  const [sources] = useState(() => new WeakMap<File, Handoff | 'Created here'>())
  const [confirmed, confirm] = useState(false)
  const [files, setFiles] = useState<Inputs>({})
  const [session, setSession] = useState<Session>(empty)
  function source(key: keyof Inputs) {
    const file = files[key]
    return file ? sources.get(file) ?? 'User-selected' : 'Not loaded'
  }
  function dropWorker() {
    if (workerRef.current) {
      workerRef.current.worker.terminate()
      workerRef.current = null
    }
  }
  function getWorker(): WarmWorker {
    if (!workerRef.current) {
      workerRef.current = { worker: new ReviewWorker(), initialized: false }
    }
    return workerRef.current
  }
  useEffect(() => dropWorker, [])
  function select(id?: keyof Inputs, file?: File, origin?: 'Created here') {
    if (file && origin) sources.set(file, origin)
    if (!id) slotCacheRef.current = {}
    paused.current = false
    run.current++
    confirm(false)
    setSession(empty())
    setFiles((previous) => {
      if (!id) { return {} }
      const next = { ...previous }
      if (file) next[id] = file
      else delete next[id]
      if (id === 'wav-a') delete next['backup-a']
      if (id === 'wav-b') delete next['backup-b']
      return next
    })
  }
  useEffect(() => {
    if (paused.current) return
    if (!files['wav-a'] && !files['wav-b']) dropWorker()
    const id = ++run.current
    const controller = new AbortController()
    const { signal } = controller
    const current = () => !signal.aborted && run.current === id
    const update = (slot: Slot, state: State) => {
      if (current()) setSession((s) => ({ ...s, reviews: { ...s.reviews, [slot]: state } }))
    }
    async function start() {
      const previews: Session['previews'] = {}
      const trust = { brief: new Uint8Array(0), policy: new Uint8Array(0), validators: new Uint8Array(0) }
      await Promise.all(
        (['brief', 'policy', 'validators'] as const).map(async (key) => {
          const file = files[key]
          if (!file) return
          const bytes = await read(file, key, signal)
          trust[key] = bytes
          previews[key] = await preview(key, bytes)
        }),
      )
      if (!current()) return
      const preserved: Session['reviews'] = {}
      for (const slot of ['a', 'b'] as const) {
        const file = files[`wav-${slot}`]
        const sidecar = files[`backup-${slot}`]
        const cached = slotCacheRef.current[slot]
        if (
          file &&
          cached &&
          cached.wav === file &&
          cached.backup === sidecar &&
          cached.brief === files.brief &&
          cached.policy === files.policy &&
          cached.validators === files.validators
        ) {
          preserved[slot] = { result: cached.result }
        } else {
          delete slotCacheRef.current[slot]
        }
      }
      setSession({ previews, reviews: preserved })
      // Keep one WASM heap alive at a time, even when comparing two maximum-size packages.
      for (const slot of ['a', 'b'] as const) {
        const file = files[`wav-${slot}`]
        const sidecar = files[`backup-${slot}`]
        if (!file || !current() || preserved[slot]) continue
        update(slot, { loading: true })
        try {
          const [wav, backup] = await Promise.all([
            readWavForReview(file, signal),
            sidecar ? read(sidecar, 'backup', signal) : Promise.resolve(undefined),
          ])
          const large = wav.byteLength > 16 * 1024 * 1024 || (backup?.byteLength ?? 0) > 16 * 1024 * 1024
          const result = await verify({ wav, backup, ...trust }, signal, getWorker, dropWorker)
          // Release grown WASM linear memory after large containers so comparison peaks stay bounded.
          if (large) dropWorker()
          if (current()) {
            slotCacheRef.current[slot] = {
              wav: file,
              backup: sidecar,
              brief: files.brief,
              policy: files.policy,
              validators: files.validators,
              result,
            }
          }
          update(slot, { result })
        } catch (e) {
          update(slot, { error: e instanceof Error ? e.message : 'Review failed. Select the file again.' })
        }
      }
    }
    start().catch((e) => {
      if (current())
        setSession({ ...empty(), error: e instanceof Error ? e.message : 'Check your trust files.' })
    })
    return () => controller.abort()
  }, [files])
  function replace(inputs: Inputs, { pause = false, origin }: { pause?: boolean; origin?: Handoff } = {}) {
    if (origin) for (const file of Object.values(inputs)) sources.set(file, origin)
    slotCacheRef.current = {}
    paused.current = pause
    run.current++
    confirm(false)
    setSession(empty())
    setFiles(inputs)
  }
  return { ...session, paused: paused.current, files, select, run, replace, source, confirmed, confirm }
}
export type Selection = ReturnType<typeof useSession>
