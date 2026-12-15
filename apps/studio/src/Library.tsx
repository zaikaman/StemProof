import { activity } from '@stemproof/ui'
import { PeopleFields } from './orders/People'
import type { Status } from './orders/state'
import { Handoff } from './Handoff'
import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import { liveQuery } from 'dexie'
import {
  SoundField,
  IconFolder,
  IconFile,
  IconShieldCheck,
  IconKey,
  Instrument,
  SleevePrint,
  SymbolIcon,
} from '@stemproof/ui'
import { db, principal } from './orders/db'
import { labels } from './orders/PaymentStatus'
import { copyDraft, type Draft } from './orders/draft'
import { createProject, type Arrangement } from './orders/project'
import { loadSource, storeSource } from './media/sourceStore'
import type { MonoSource } from './media/import'
import { Studio } from './timeline/Studio'
import { Progress, Artwork, approvals, orderAction } from './Progress'
import { Room, LinkRow } from './Room'

const TeamSummary = lazy(() => import('./Team').then((m) => ({ default: m.TeamSummary })))

export type Entry = { key: string; updatedAt: number; data: Draft; status?: Status | undefined }
type Mode = 'app' | 'projects' | 'templates' | 'new'
const start = (title = '', digests = ['', '', '']): Entry => {
  const project = createProject()
  return { key: 'local/' + project.orderId, updatedAt: 0, data: { project, title, digests, setupOnly: true } }
}
function duplicate(entry: Entry): Entry {
  const data = copyDraft(entry.data)
  data.title = (data.title || 'Campaign').slice(0, 115) + ' copy'
  return { key: 'local/' + data.project.orderId, updatedAt: 0, data }
}
async function entries() {
  const [rows, orders, editions] = await Promise.all([
    db.projects.toArray(),
    db.orders.toArray(),
    db.editions.toArray(),
  ])
  const projects = rows
    .flatMap((row) => {
      const data = row.data as Draft
      if (!data?.project?.orderId) return []
      const order = orders.find(
        (o) =>
          o.profile === row.profile &&
          row.key.startsWith(o.profile + '/' + o.purchase.checkout + '/') &&
          o.purchase.orderId === data.project.orderId &&
          o.purchase.payer === data.project.payer,
      )
      return [
        {
          ...row,
          data,
          status: order?.status,
          updatedAt: Math.max(row.updatedAt, order?.updatedAt ?? 0),
        },
      ]
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const latest = orders.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  const deliveries = editions.sort((a, b) => b.createdAt - a.createdAt).slice(0, 3)
  return { projects, latest, deliveries }
}

export function Library({ mode, resume }: { mode: Mode; resume: (item: Entry) => void }) {
  const [note, write] = useState<'client' | 'musician'>()
  const [, refreshTime] = useState(0)
  const [library, set] = useState<Awaited<ReturnType<typeof entries>>>()
  const items = library?.projects ?? []
  const searchBox = useRef<HTMLInputElement>(null)
  const [error, fail] = useState('')
  const [query, search] = useState('')
  const [filter, change] = useState('All')
  const [current, open] = useState<Entry | undefined>(() => (mode === 'new' ? start() : undefined))
  useEffect(() => {
    const sub = liveQuery(entries).subscribe({
      next: set,
      error: () => fail('Local storage is unavailable. Allow browser storage to save projects.'),
    })
    return () => sub.unsubscribe()
  }, [])
  useEffect(() => {
    const deadlines = items.flatMap(
      (item) => item.data.round?.quotes.flatMap((q) => (q ? [Number(q.item.acceptBefore) * 1000] : [])) ?? [],
    )
    const schedule = () => {
      const now = Date.now()
      const next = deadlines.filter((t) => t > now).sort((a, b) => a - b)[0]
      if (!next) return
      timer = window.setTimeout(
        () => {
          refreshTime((n) => n + 1)
          schedule()
        },
        Math.min(next - now + 1, 2147483647),
      )
    }
    let timer: number | undefined
    schedule()
    return () => clearTimeout(timer)
  }, [items])
  if (note) return <Handoff kind={note} close={() => write(undefined)} />
  if (current)
    return (
      <Sketch
        key={current.key + ':' + current.updatedAt}
        entry={current}
        resume={resume}
        reopen={open}
        close={() => {
          if (mode === 'projects') open(undefined)
          else location.hash = 'projects'
        }}
      />
    )
  if (!library && !error)
    return (
      <p className="room" role="status">
        Opening saved projects…
      </p>
    )
  const now = Date.now()
  const latest = library?.latest
  const term = query.trim().toLowerCase()
  const list = items.flatMap((item) => {
    if (item.key.startsWith('template/') !== (mode === 'templates')) return []
    if (!(item.data.title || 'Untitled campaign').toLowerCase().includes(term)) return []
    const pending = !item.status && mode !== 'templates' ? approvals(item.data, now) : undefined
    if (filter !== 'All' && (filter === 'Drafts') !== (!item.status && !pending)) return []
    return [{ item, pending }]
  })
  // Keep the most recent update first among projects with the same urgency.
  if (mode === 'app')
    list.sort(
      (a, b) =>
        Number(!!b.pending) - Number(!!a.pending) ||
        (a.pending?.deadline ?? Infinity) - (b.pending?.deadline ?? Infinity) ||
        b.item.updatedAt - a.item.updatedAt,
    )
  const rows = list.slice(0, mode === 'app' ? 3 : undefined).map(({ item, pending }) => {
    return (
      <div className="room-list" key={item.key}>
        <div className="flex items-center gap-3">
          <SleevePrint id={item.data.project.campaignId} />
          <div>
            <strong>{item.data.title || 'Untitled campaign'}</strong>
            <p className="sp-field-hint">
              {item.status
                ? labels[item.status]
                : (pending?.status ??
                  (item.data.round
                    ? 'Collecting approvals'
                    : mode === 'templates'
                      ? 'Project template'
                      : 'Draft'))}{' '}
              · {new Date(item.updatedAt).toLocaleDateString()}
            </p>
            {item.status && <p>{orderAction[item.status]}</p>}
            {pending && (
              <>
                <p>{pending.next}</p>
                {pending.timing && <p className="sp-field-hint">{pending.timing}</p>}
              </>
            )}
            {pending && (
              <div className="approval-list">
                {pending.states.map(({ part, name, status }, i) => (
                  <span key={part}>
                    <Instrument index={i} />
                    {name ? name + ' · ' : ''}
                    {part} · {status}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {mode !== 'templates' && (
            <button className="fc-btn fc-btn-ghost" onClick={() => open(duplicate(item))}>
              Duplicate
            </button>
          )}
          <button
            className="fc-btn fc-btn-secondary"
            onClick={() =>
              mode === 'templates'
                ? open(duplicate(item))
                : item.key.startsWith('local/')
                  ? open(item)
                  : resume(item)
            }
          >
            {mode === 'templates'
              ? 'Use template'
              : item.status
                ? 'Open order'
                : (pending?.action ?? 'Resume')}
          </button>
        </div>
      </div>
    )
  })
  if (mode === 'app')
    return (
      <Room
        returning={
          !!(principal || items.length || latest || activity.request || activity.verification || error)
        }
        recent={
          <>
            {error && <p role="alert">{error}</p>}
            {principal && (
              <Suspense fallback={<p role="status">Checking team requests…</p>}>
                <TeamSummary />
              </Suspense>
            )}
            {activity.request && (
              <>
                <h2>Last request in this tab</h2>
                <LinkRow
                  href="#contributor"
                  title={activity.request.label}
                  detail={
                    new Date(activity.request.at).toLocaleTimeString() +
                    ' · Reopen your files to review the request.'
                  }
                  icon={<IconKey />}
                />
              </>
            )}
            {!!rows.length && (
              <>
                <h2>Continue working</h2>
                {rows}
                <a className="sp-link-btn mt-3" href="#projects">
                  All projects
                </a>
              </>
            )}
            {latest && (
              <>
                <h2>{latest.status === 'ready' ? 'Latest delivery preparation' : 'Latest payment update'}</h2>
                <LinkRow
                  href="#workspace"
                  title={
                    labels[latest.status] +
                    ' · ' +
                    latest.purchase.orderId.slice(0, 8) +
                    '…' +
                    latest.purchase.orderId.slice(-8)
                  }
                  detail={orderAction[latest.status] + ' Open Orders to find this reference.'}
                  icon={<IconFile />}
                />
              </>
            )}
            {!!library?.deliveries.length && (
              <>
                <h2>Recent delivery files</h2>
                {library.deliveries.map((edition) => (
                  <LinkRow
                    key={edition.key}
                    href="#workspace"
                    icon={<IconFile />}
                    title={'Edition ' + edition.digest.slice(0, 16)}
                    detail={
                      new Date(edition.createdAt).toLocaleString() +
                      ' · Open Orders to review this saved edition. Saving does not confirm receipt.'
                    }
                  />
                ))}
              </>
            )}
            {activity.verification && (
              <>
                <h2>Last verification in this tab</h2>
                <LinkRow
                  href="#verify"
                  title={activity.verification.label}
                  detail={
                    new Date(activity.verification.at).toLocaleTimeString() +
                    ' · Select the delivery files again to recheck.'
                  }
                  icon={<IconShieldCheck />}
                />
              </>
            )}
          </>
        }
      />
    )
  return (
    <>
      <section className="room">
        {mode === 'templates' ? (
          <>
            <h2>Library</h2>
            <LinkRow
              href="#listen"
              title="Guided comparison"
              detail="Try two licenses with all the supporting files included."
              icon={<SymbolIcon name="record" />}
            />
            <LinkRow
              href="#examples"
              title="Examples"
              detail="Download the historical testnet recordings, briefs and review files."
              icon={<IconFile />}
            />
            <h2>Start with a template</h2>
            <LinkRow
              href="#new"
              title="Advertising campaign"
              icon={<IconFolder />}
              detail="Set up a three-part mix and collect approvals."
            />
            <LinkRow
              href="#brief"
              title="Campaign brief"
              icon={<IconFile />}
              detail="Prepare independent review instructions for a specific recipient and time."
            />
            <LinkRow
              onSelect={() => write('musician')}
              href="#contributor"
              title="Contributor request"
              icon={<IconKey />}
              detail="Write instructions for a musician to review and sign their part."
            />
            <LinkRow
              onSelect={() => write('client')}
              href="#workspace"
              title="Client delivery"
              icon={<IconShieldCheck />}
              detail="Prepare a personalized verification checklist for a client."
            />
            <h2>Your templates</h2>
            {!rows.length && (
              <p className="room-note">
                Choose “Save as template” in a draft to reuse your recordings and arrangement. Each new
                project starts with fresh IDs and approvals.
              </p>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2>Projects on this device</h2>
              <a className="fc-btn fc-btn-primary" href="#new">
                New project
              </a>
            </div>
            <p className="room-note">
              Your drafts stay in this browser. Keep your originals and save a recovery file for each order.
            </p>
            <div className="project-filters">
              <input
                ref={searchBox}
                className="sp-input"
                aria-label="Find project"
                type="search"
                placeholder="Find a project"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <select
                aria-label="Project status"
                className="sp-select"
                value={filter}
                onChange={(e) => change(e.target.value)}
              >
                {['All', 'Drafts', 'In progress'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </div>
            {!error &&
              !rows.length &&
              (items.some((x) => !x.key.startsWith('template/')) ? (
                <div role="status">
                  No projects match this search.{' '}
                  <button
                    className="sp-link-btn"
                    onClick={() => {
                      search('')
                      change('All')
                      searchBox.current?.focus()
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                <LinkRow
                  href="#templates"
                  title="Start your first project"
                  detail="Choose a template or create a new advertising campaign."
                  icon={<SymbolIcon name="record" />}
                />
              ))}
            <a href="#workspace" className="sp-link-btn mb-3">
              View orders or recover a payment
            </a>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {rows}
      </section>
      {!rows.length && !query && <SoundField scene="keys" />}
    </>
  )
}

function Sketch({
  entry,
  resume,
  reopen,
  close,
}: {
  entry: Entry
  resume: (item: Entry) => void
  reopen: (item: Entry) => void
  close: () => void
}) {
  const [conflict, setConflict] = useState(false)
  const firstRecording = useRef<HTMLInputElement>(null)
  async function reloadSaved() {
    try {
      const saved = await db.projects.get(entry.key)
      if (!saved) throw Error()
      reopen({ ...saved, data: saved.data as Draft })
    } catch {
      fail('Could not reopen this draft. Check storage and open Projects.')
    }
  }
  const [draft, set] = useState(entry.data)
  const [sources, attach] = useState<(MonoSource | null)[]>([null, null, null])
  const [busy, wait] = useState(true)
  const [error, fail] = useState('')
  const [message, report] = useState('')
  const revision = useRef(entry.updatedAt)
  const writes = useRef(Promise.resolve())
  const [step, move] = useState(entry.updatedAt || entry.data.digests.some(Boolean) ? 1 : 0)
  const files = sources.filter((f): f is MonoSource => !!f)
  useEffect(() => {
    let alive = true
    void Promise.all(
      entry.data.digests.map(async (id) => (id ? loadSource(id).catch(() => null) : null)),
    ).then((values) => {
      if (!alive) return
      attach(values)
      wait(false)
      if (!entry.updatedAt && entry.data.title) save(entry.data)
      if (values.some((v, i) => !v && entry.data.digests[i]))
        fail('A recording is missing. Reattach it before continuing.')
    })
    return () => {
      alive = false
    }
  }, [entry])
  function save(data: Draft) {
    set(data)
    report('Saving…')
    writes.current = writes.current.then(async () => {
      revision.current = await db.transaction('rw', db.projects, async () => {
        const row = await db.projects.get(entry.key)
        if ((row?.updatedAt ?? 0) !== revision.current)
          throw Error('This draft changed elsewhere. Reopen it from Projects.')
        const updatedAt = Math.max(Date.now(), revision.current + 1)
        await db.projects.put({ key: entry.key, profile: 'local', updatedAt, data })
        return updatedAt
      })
      if (sequence === writes.current) report('Saved on this device')
    })
    const sequence = writes.current
    void writes.current.catch((e) => {
      setConflict(true)
      report('Unsaved')
      fail(e instanceof Error ? e.message : 'Check local storage.')
    })
  }
  async function importPart(file: File, i: number) {
    wait(true)
    fail('')
    try {
      const source = await storeSource(file)
      if (sources.some((v, j) => j !== i && v?.digest === source.digest))
        throw Error('Choose a different recording for each part.')
      const values = sources.map((v, j) => (j === i ? source : v))
      attach(values)
      save({ ...draft, digests: values.map((v) => v?.digest ?? ''), mix: undefined })
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Check your WAV file.')
    } finally {
      wait(false)
    }
  }
  async function proceed(template: boolean) {
    wait(true)
    try {
      await writes.current
      if (!revision.current) throw Error('Save your project before continuing.')
      if (template) {
        const copy = duplicate({ ...entry, data: draft })
        copy.data.title = draft.title || 'Advertising campaign'
        await db.projects.add({
          key: 'template/' + copy.data.project.orderId,
          profile: 'local',
          updatedAt: Date.now(),
          data: copy.data,
        })
        report('Saved in Templates')
      } else resume({ ...entry, data: draft, updatedAt: revision.current })
    } catch {
      fail('Could not save this draft. Check storage and reopen Projects.')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <section className="room">
        <button className="sp-link-btn mb-4" onClick={close} disabled={busy || message === 'Saving…'}>
          Back to projects
        </button>
        <Progress step={step} />
        <div className="flex flex-wrap justify-between">
          <h2>{step === 2 ? 'Set up your team' : step ? 'Arrange your recordings' : 'Name your campaign'}</h2>
          <small role="status">{busy ? 'Preparing project…' : message}</small>
        </div>

        {step === 2 ? (
          <>
            <PeopleFields
              title={draft.title ?? ''}
              people={draft.project.people}
              setup
              onContinue={() => void proceed(false)}
              busy={busy}
              change={(people) => save({ ...draft, project: { ...draft.project, people } })}
            />
            <div className="flex items-center flex-wrap gap-3 mt-4">
              <button className="fc-btn fc-btn-primary" disabled={busy} onClick={() => void proceed(false)}>
                Continue with reviewed team
              </button>

              <button className="sp-link-btn" onClick={() => move(1)}>
                Back to recordings
              </button>
            </div>
          </>
        ) : !step ? (
          <div className="start-project">
            <Artwork title={draft.title || 'Untitled campaign'} id={draft.project.campaignId} />
            <form
              onSubmit={(e) => {
                e.preventDefault()
                move(1)
                requestAnimationFrame(() => firstRecording.current?.focus())
              }}
            >
              <label className="sp-field">
                Project name
                <input
                  required
                  maxLength={120}
                  className="sp-input"
                  value={draft.title ?? ''}
                  onChange={(e) => save({ ...draft, title: e.target.value })}
                />
              </label>
              <p className="room-note">
                For short ads only. Bring drums, bass and keys as three distinct mono WAVs, 48 kHz, 16-bit
                PCM, up to 30 seconds each. Edits are six seconds. Projects stay on this device. Payment uses
                Stellar testnet funds.
              </p>
              <button className="fc-btn fc-btn-primary" disabled={busy || !draft.title?.trim()}>
                Add recordings
              </button>
            </form>
          </div>
        ) : (
          <>
            <button className="sp-link-btn" onClick={() => move(0)}>
              Rename {draft.title}
            </button>
            <p className="room-note">
              Choose three different mono WAV files, 48 kHz, 16-bit PCM, up to 30 seconds each. Preview the
              arrangement below once all three are loaded.
            </p>
            {['Drums', 'Bass', 'Keys'].map((part, i) => (
              <div className="room-list" key={part}>
                <div className="flex items-center gap-3">
                  <Instrument index={i} />
                  <strong>{part}</strong>
                  {sources[i] && <span>{(sources[i]!.frames / 48000).toFixed(2)} seconds</span>}
                </div>
                <label className="fc-btn fc-btn-secondary">
                  <input
                    ref={i === 0 ? firstRecording : undefined}
                    type="file"
                    className="sr-only-file"
                    disabled={busy}
                    accept=".wav"
                    aria-label={part + ' WAV'}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void importPart(file, i)
                      e.target.value = ''
                    }}
                  />
                  {sources[i] ? 'Replace' : 'Choose WAV'}
                </label>
              </div>
            ))}
            <div className="flex flex-wrap gap-3 mt-4">
              <button
                className="fc-btn fc-btn-primary"
                disabled={busy || files.length !== 3 || !draft.title?.trim()}
                onClick={() => {
                  move(2)
                  window.scrollTo(0, 0)
                }}
              >
                Set up contributors
              </button>
              <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={() => void proceed(true)}>
                Save as template
              </button>
            </div>
          </>
        )}
        {(error || conflict) && (
          <div className="sp-alert sp-alert-fail" role="alert">
            {error}
            {conflict && (
              <>
                <p>Reopening discards unsaved edits in this tab. You can keep them in a separate copy.</p>
                <button className="fc-btn fc-btn-secondary" onClick={() => void reloadSaved()}>
                  Reopen saved project
                </button>{' '}
                <button
                  className="fc-btn fc-btn-secondary"
                  onClick={() => reopen(duplicate({ ...entry, data: draft }))}
                >
                  Save edits as a copy
                </button>
              </>
            )}
          </div>
        )}
      </section>
      {files.length === 3 && step === 1 && (
        <Studio
          key={draft.digests.join()}
          profile="local"
          orderId={draft.project.orderId}
          sources={files}
          initial={draft.mix ?? null}
          onChange={(mix: Arrangement) => {
            if (JSON.stringify(mix) !== JSON.stringify(draft.mix)) save({ ...draft, mix })
          }}
        />
      )}
    </>
  )
}
