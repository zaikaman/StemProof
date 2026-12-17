import { useEffect, useRef, useState } from 'react'
import { provisionedRoots } from '@stemproof/ui'
import { replayPolicies, pinned } from './campaign'
import { provenance } from './files'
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

function verify(request: Request, signal: AbortSignal): Promise<Result> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = new ReviewWorker()
    const timeout = setTimeout(() => finish('TIMEOUT'), 30_000)
    const cancel = () => finish('CANCELLED')
    function finish(reply: Reply | 'TIMEOUT' | 'CANCELLED' | 'WORKER_ERROR') {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      worker.terminate()
      if (typeof reply !== 'string' && 'result' in reply) resolve(reply.result)
      else
        reject(
          new Error(
            'Review stopped (' +
              (typeof reply === 'string' ? reply : reply.error) +
              '). Select your file again.',
          ),
        )
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = () => finish('WORKER_ERROR')
    worker.onmessage = ({ data }: MessageEvent<Reply>) => finish(data)
    try {
      worker.postMessage(
        request,
        request.backup ? [request.wav.buffer, request.backup.buffer] : [request.wav.buffer],
      )
    } catch {
      finish('WORKER_ERROR')
    }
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
  const roots = useRef(provisionedRoots())
  const run = useRef(0)
  const paused = useRef(false)
  const [files, setFiles] = useState<Inputs>({})
  const [session, setSession] = useState<Session>(empty)
  function select(id?: keyof Inputs, file?: File) {
    paused.current = false
    run.current++
    setSession(empty())
    setFiles((previous) => {
      if (!id) { roots.current = provisionedRoots(); return {} }
      const next = { ...previous }
      const policy = previous.policy
      if (policy && (id === 'brief' || id === 'policy' || id === 'validators') &&
          (replayPolicies.has(policy) || provenance.get(policy)?.packet.payload.brief)) {
        delete next.brief
        delete next.policy
        delete next.validators
      } else if ((id === 'policy' || id === 'validators') && previous.policy && provenance.has(previous.policy)) {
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
      for (const key of ['brief', 'policy', 'validators'] as const) {
        const file = files[key]
        if (!file) continue
        trust[key] = await read(file, key, signal)
        previews[key] = await preview(key, trust[key])
      }
      if (!current()) return
      setSession({ previews, reviews: {} })
      // Keep one WASM heap alive at a time, even when comparing two maximum-size packages.
      for (const slot of ['a', 'b'] as const) {
        const file = files[`wav-${slot}`]
        const sidecar = files[`backup-${slot}`]
        if (!file || !current()) continue
        update(slot, { loading: true })
        try {
          const wav = await read(file, 'wav', signal)
          const backup = sidecar ? await read(sidecar, 'backup', signal) : undefined
          if (files.policy && replayPolicies.has(files.policy) &&
            !(await pinned('masters/a.wav',wav)) && !(await pinned('masters/b.wav',wav))) {
            update(slot,{error:'This recording differs from the original replay. Use independent trust for your own work.'})
            continue
          }
          const result = await verify({ wav, backup, ...trust }, signal)
          const managed = files.policy && provenance.get(files.policy)
          if (managed) {
            const purchase = Number(result.report.context.purchasedAt) * 1000
            if (!purchase || purchase < managed.from || purchase >= managed.until) {
              update(slot, { error: 'Review required. Obtain a signed snapshot covering the purchase date.' })
              continue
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
  function replace(inputs: Inputs, pause = false) {
    paused.current = pause
    run.current++
    setSession(empty())
    setFiles(inputs)
  }
  return { ...session, paused: paused.current, files, select, run, replace, roots }
}
export type Selection = ReturnType<typeof useSession>
