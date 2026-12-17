import { useEffect, useState } from 'react'
import { formatUtcSeconds } from './time'
import { authenticate, type Managed, type Root, type Scope } from './managedTrust'

export function projectScope(search = location.search): Scope | undefined {
  if (location.protocol !== 'https:') return
  const query = new URLSearchParams(search)
  const space = query.get('space'),
    project = query.get('project')
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
  if (space && project && uuid.test(space) && uuid.test(project)) return { space, project }
}
export function provisionedRoots(): Root[] {
  try {
    return JSON.parse(import.meta.env.VITE_STEMPROOF_ROOTS || '[]')
  } catch {
    return []
  }
}
type Version = { id: string; revision: number; first_ledger: number; last_ledger: number }
function base(scope: Scope) {
  return '/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/'
}
export async function stillCurrent(managed: Managed, signal: AbortSignal) {
  const p = managed.packet.payload
  const info = await read(base(p) + 'trust', signal)
  return (
    info.available &&
    !info.pending &&
    (!info.automatic || info.confirmed === !!p.brief) &&
    info.history[0]?.id === p.id &&
    Date.now() < p.expires
  )
}
async function read(path: string, signal: AbortSignal) {
  const response = await fetch(path, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  })
  if (!response.ok) throw Error('Unavailable')
  return response.json()
}
export function ConnectedTrust({
  scope,
  historical,
  onOpen,
  onClear,
}: {
  scope: Scope
  historical: boolean
  onOpen: (m: Managed) => void
  onClear: () => void
}) {
  const [versions, setVersions] = useState<Version[]>([])
  const [selected, choose] = useState('')
  const [retry, reload] = useState(0)
  const [message, status] = useState('')
  const [failed, fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    const path = base(scope)
    async function load() {
      fail(false)
      status('Checking the project…')
      let info = await read(path + 'trust', signal)
      async function update(action: string, values: Record<string, string> = {}) {
        const response = await fetch(path + action, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...values,
            expectedRevision: info.revision,
            operationId: crypto.randomUUID(),
          }),
        })
        if (!response.ok && response.status !== 409) throw Error()
      }
      if (info.automatic && info.producer && info.available && info.ready && !info.history.length) {
        await update('activate')
        info = await read(path + 'trust', signal)
      }
      signal.throwIfAborted()
      const list: Version[] = info.history
      setVersions(list)
      if (!historical && !info.available) throw Error()
      if (!list.length || (!historical && info.pending)) {
        status(
          info.automatic
            ? 'Waiting for the editor and three musicians to verify their keys and payouts.'
            : 'Pending approval. Ask your independent reviewer to confirm the project roster.',
        )
        return
      }
      const version = selected ? list.find((v) => v.id === selected) : list[0]
      if (!version) throw Error()
      if (
        (historical || info.confirmed) &&
        info.automatic &&
        info.available &&
        (info.producer || info.client)
      )
        await update('snapshots', { policyId: version.id })
      const packet = await read(path + 'policies/' + version.id + '?revision=' + version.revision, signal)
      const managed = await authenticate(packet, provisionedRoots(), scope, historical)
      signal.throwIfAborted()
      if (info.automatic && !historical && info.confirmed && !packet.payload.brief) throw Error()
      if (packet.payload.id !== version.id || packet.payload.revision !== version.revision) throw Error()
      onOpen(managed)
      status('')
    }
    void load().catch(() => {
      if (signal.aborted) return
      fail(true)
      status('Review required. Check sign-in, authority access and the policy dates.')
    })
    return () => controller.abort()
  }, [scope.project, scope.space, historical, retry, selected])
  return (
    <div className="flex flex-col items-start gap-3">
      {message && (
        <p className="room-note m-0" role={failed ? 'alert' : 'status'}>
          {message}
        </p>
      )}
      {historical && versions.length > 1 && (
        <label className="sp-field">
          Policy ledgers
          <select
            className="sp-select"
            value={selected || versions[0]?.id}
            onChange={(e) => {
              onClear()
              choose(e.target.value)
            }}
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.first_ledger}–{v.last_ledger}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        className="fc-btn fc-btn-secondary fc-btn-sm"
        onClick={() => {
          onClear()
          reload((v) => v + 1)
        }}
      >
        Check again
      </button>
    </div>
  )
}
export function Provenance({ managed }: { managed: Managed }) {
  const p = managed.packet.payload
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(managed.packet)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'review-' + p.id + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const utc = (ms: number) => formatUtcSeconds(Math.floor(ms / 1000))
  return (
    <div className="sp-field-hint flex flex-col items-start gap-1.5">
      <p role="status">
        Confirmed by <bdi className="break-all">{p.issuer}</bdi> · Revision {p.revision}
      </p>
      <p>Checked through {utc(p.asOf)}</p>
      <p>Policy expires {utc(p.expires)}</p>
      {p.revocations.length > 0 && <p>Withdrawn. Earlier purchases only.</p>}
      <p>Offline review cannot detect later revocations.</p>
      <button className="fc-btn fc-btn-secondary fc-btn-sm mt-2" type="button" onClick={download}>
        Save signed package
      </button>
    </div>
  )
}
