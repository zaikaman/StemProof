import { useEffect, useRef, useState } from 'react'
import { loadWasmModule } from '@stemproof/wasm-source'
import { replayPolicies, pinnedAny } from './campaign'
import ReviewWorker from './worker?worker&inline'
import type { Reply, Request, Result } from './worker'
import { read, sha256, type External, type Inputs, type Slot } from './files'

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

function verify(
  request: Request,
  signal: AbortSignal,
  getWorker: () => WarmWorker,
  dropWorker: () => void,
): Promise<Result> {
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
      if (typeof reply !== 'string' && 'result' in reply) {
        entry.initialized = true
        resolve(reply.result)
      } else {
        if (typeof reply === 'string' || reply.error === 'INIT_FAILED') dropWorker()
        else entry.initialized = true
        reject(
          new Error(
            'Review stopped (' +
              (typeof reply === 'string' ? reply : reply.error) +
              '). Select your file again.',
          ),
        )
      }
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = () => finish('WORKER_ERROR')
    worker.onmessage = ({ data }: MessageEvent<Reply>) => finish(data)
    const send = async () => {
      let payload: Request = request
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

async function preview(kind: External, bytes: Uint8Array<ArrayBuffer>): Promise<Preview> {
  // Display only. The worker always receives the exact original bytes.
  let values: Record<string, unknown> = {}
  if (kind !== 'validators') {
    try {
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      if (data?.schema === 'stemproof/' + kind + '/1') values = data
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
  const [files, setFiles] = useState<Inputs>({})
  const [session, setSession] = useState<Session>(empty)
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
  function select(id?: keyof Inputs, file?: File) {
    paused.current = false
    run.current++
    setSession(empty())
    setFiles((previous) => {
      if (!id) { return {} }
      const next = { ...previous }
      const policy = previous.policy
      if (policy && (id === 'brief' || id === 'policy' || id === 'validators') &&
          (replayPolicies.has(policy))) {
        delete next.brief
        delete next.policy
        delete next.validators
      }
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
      setSession({ previews, reviews: {} })
      // Keep one WASM heap alive at a time, even when comparing two maximum-size packages.
      for (const slot of ['a', 'b'] as const) {
        const file = files[`wav-${slot}`]
        const sidecar = files[`backup-${slot}`]
        if (!file || !current()) continue
        update(slot, { loading: true })
        try {
          const [wav, backup] = await Promise.all([
            read(file, 'wav', signal),
            sidecar ? read(sidecar, 'backup', signal) : Promise.resolve(undefined),
          ])
          if (
            files.policy &&
            replayPolicies.has(files.policy) &&
            !(await pinnedAny(['masters/a.wav', 'masters/b.wav'], wav))
          ) {
            update(slot,{error:'This recording differs from the original replay. Use independent trust for your own work.'})
            continue
          }
          const result = await verify({ wav, backup, ...trust }, signal, getWorker, dropWorker)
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
  function replace(inputs: Inputs, pause = false) {
    paused.current = pause
    run.current++
    setSession(empty())
    setFiles(inputs)
  }
  return { ...session, paused: paused.current, files, select, run, replace }
}
export type Selection = ReturnType<typeof useSession>
