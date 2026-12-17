import { useWallet } from './wallet/WalletContext'
import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { IconChevronDown, LoadingNote } from '@stemproof/ui'
import type { Policy } from '@stemproof/stellar'
import { db, principal } from './orders/db'
import { copyDraft, key, packDraft, unpackDraft, saveDraft, type Draft } from './orders/draft'
import { checksum } from './sealed'
import { KeyInput, unlockFiles } from './Team'

type Props = {
  policy: Policy
  project: Draft['project']
  space: string
  remote: string
  restore: (draft: Draft, revision: number) => Promise<void>
  disabled: boolean
}

export default function ProjectSync({ policy, project, space, remote, restore, disabled }: Props) {
  const [message, tell] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [active, start] = useState(false)
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const stop = useRef<() => void>(() => {})
  const watching = useRef('')
  useEffect(() => {
    if (active && watching.current !== key(policy, project)) stop.current()
  }, [active, policy, project])
  const path = '/api/v2/spaces/' + space + '/projects/' + remote + '/revisions'
  const scope = principal + path
  const {wallet, openModal} = useWallet()
  const form = useRef<HTMLFormElement>(null)
  const session = useRef(0)
  useEffect(() => () => {
    session.current++
    stop.current()
  }, [scope, wallet])
  async function request(suffix: string, bytes?: Uint8Array) {
    const r = await fetch(path + suffix, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'X-StemProof-Account': principal, 'Content-Type': 'application/octet-stream' },
      ...(bytes ? { method: 'POST', body: bytes.slice() } : {}),
    })
    if (r.status === 412) location.reload()
    if (r.status === 409)
      throw Error('Another version was saved. Keep working locally or open the latest version to compare.')
    if (!r.ok)
      throw Object.assign(Error('Could not sync. Check your session and project access, then retry.'), {
        status: r.status,
      })
    return r
  }
  async function connect(load: boolean, recovery?: File) {
    const startSession = session.current
    wait(true)
    fail('')
    tell('')
    try {
      if (!wallet) return openModal({autoClose:true})
      const box = await unlockFiles(wallet, !load && !recovery)
      if (session.current !== startSession) return
      if (recovery) {
        if (recovery.size > 42 * 1024 * 1024) throw Error('Choose a local encrypted project backup.')
        const bytes = await box.read(new Uint8Array(await recovery.arrayBuffer()))
        const draft = await unpackDraft(policy, bytes, scope, 0)
        const copy = copyDraft(draft)
        const saved = await saveDraft(policy, copy, 0)
        await restore(copy, saved)
        tell('Recovered as a separate local draft. Request fresh approvals.')
        form.current?.reset()
        return
      }
      const head = await (await request('')).json()
      let version: number = head.revision
      let id = key(policy, project)
      let previous = 0
      if (load) {
        if (!version) throw Error('No hosted version yet. Save a local project and start sync first.')
        const bytes = new Uint8Array(await (await request('/' + version)).arrayBuffer())
        if ((await checksum(bytes)) !== head.digest) throw Error('Version changed. Retry the download.')
        const draft = await unpackDraft(policy, await box.read(bytes), scope, version)
        id = key(policy, draft.project)
        const local = await db.projects.get(id)
        if (local && JSON.stringify(local.data) !== JSON.stringify(draft)) {
          if (
            !confirm(
              'Local changes differ. Save a separate encrypted backup of this device’s draft and open the hosted version? Cancel to keep local changes.',
            )
          )
            return
          const copy = await box.write(await packDraft(policy, local.data as Draft, scope, 0))
          const link = document.createElement('a')
          link.download = 'local-' + draft.project.orderId + '.pgp'
          link.href = URL.createObjectURL(new Blob([copy.slice()]))
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 30000)
          if (!confirm('Confirm the encrypted backup finished downloading before replacing the local draft.'))
            return
        }
        if (!form.current || session.current !== startSession) return
        previous = await saveDraft(policy, draft, local?.updatedAt ?? 0)
        await restore(draft, previous)
        tell('Synced version ' + version)
      } else {
        if (version)
          throw Error('This project already has a version. Open it first or choose an empty Team project.')
        if (!(await db.projects.get(id))) throw Error('Save the project with three recordings first.')
      }
      form.current?.reset()
      if (!form.current || session.current !== startSession) return
      watching.current = id
      let closed = false,
        queue = Promise.resolve()
      const subscription = liveQuery(() => db.projects.get(id)).subscribe({
        next(row) {
          if (!row || row.updatedAt === previous) return
          previous = row.updatedAt
          tell('Encrypting changes…')
          queue = queue
            .then(async () => {
              if (closed) return
              const bytes = await box.write(await packDraft(policy, row.data as Draft, scope, version + 1))
              if (closed) return
              const query =
                '?' +
                new URLSearchParams({
                  expectedRevision: String(version),
                  operationId: crypto.randomUUID(),
                  digest: await checksum(bytes),
                })
              if (closed) return
              const send = () => request(query, bytes)
              const response = await send().catch(async (e) => {
                if (!(e instanceof TypeError || e.name === 'TimeoutError' || e.status === 503)) throw e
                await new Promise((resolve) => setTimeout(resolve, 1500))
                if (closed) throw e
                return send()
              })
              version = (await response.json()).revision
              if (!closed && row.updatedAt === previous) tell('Synced version ' + version)
            })
            .catch((e) => {
              if (!closed) {
                stop.current()
                fail(e.message + ' Local changes are saved on this device.')
              }
            })
        },
        error() {
          stop.current()
          fail('Local storage unavailable. Reopen the project.')
        },
      })
      stop.current = () => {
        stop.current = () => {}
        closed = true
        subscription.unsubscribe()
        start(false)
        tell('Sync stopped.')
      }
      start(true)
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Check your wallet and try again.')
    } finally {
      wait(false)
    }
  }
  return (
    <section aria-label="Private project sync" className="fc-band fc-band-tight">
      <h3>Private project sync</h3>
      <p className="room-note">
        Only you can reopen this encrypted copy. Sync includes the three recordings, arrangement, brief, team
        details and approvals. Your wallet unlocks this copy until you stop sync or leave
        this project.
      </p>
      {active ? (
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => stop.current()}>
          Stop sync
        </button>
      ) : (
        <form
          ref={form}
          onSubmit={(e) => {
            e.preventDefault()
            void connect(true)
          }}
        >
          <fieldset className="room-list" disabled={disabled || busy}>
            <KeyInput />
            <div>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
                aria-expanded={recoveryOpen}
                onClick={() => setRecoveryOpen((v) => !v)}
              >
                <IconChevronDown size={14} className={recoveryOpen ? 'rotate-180' : ''} />
                Recover a local conflict backup
              </button>
              {recoveryOpen && (
                <div className="sp-card-subtle mt-2">
                  <p>
                    Use the same wallet. Only the recordings, arrangement and title carry over. Review the
                    new campaign and request fresh approvals.
                  </p>
                  <input
                    className="sp-input mt-2"
                    type="file"
                    accept=".pgp"
                    aria-label="Encrypted conflict backup"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void connect(false, file)
                    }}
                  />
                </div>
              )}
            </div>
            <button className="fc-btn fc-btn-secondary">Open latest version</button>
            <button type="button" className="fc-btn fc-btn-primary" onClick={() => void connect(false)}>
              Encrypt and sync saved project
            </button>
          </fieldset>
        </form>
      )}
      {(busy || message) && (
        busy ? (
          <LoadingNote as="p" compact className="mt-3" label="Checking version…" />
        ) : (
          <p role="status" className="sp-field-hint mt-3">
            {message}
          </p>
        )
      )}
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          {error}
        </p>
      )}
    </section>
  )
}
