import { activity, projectScope, provisionedRoots } from '@stemproof/ui'
import { PeopleFields } from './orders/People'
import type { Status } from './orders/state'
import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import { liveQuery } from 'dexie'
import {
  Dialog,
  SoundField,
  IconArrowLeft,
  IconArrowRight,
  IconPlus,
  IconEdit,
  IconFolder,
  IconFile,
  IconShieldCheck,
  IconKey,
  IconTrash,
  IconUpload,
  IconX,
  Instrument,
  ListRowsSkeleton,
  LoadingNote,
  PageSkeleton,
  SleevePrint,
  Spinner,
  StatusBadge,
  StudioHeading,
  SymbolIcon,
} from '@stemproof/ui'
import { TrustSetup } from './trust/TrustSetup'
import type { TrustBundle } from './trust/PolicyEnroll'
import { db, principal } from './orders/db'
import { labels } from './orders/PaymentStatus'
import { copyDraft, type Draft } from './orders/draft'
import { createProject, type Arrangement } from './orders/project'
import { loadSource, storeSource } from './media/sourceStore'
import type { MonoSource } from './media/import'
import { Studio } from './timeline/Studio'
import { Progress, Artwork, approvals, orderAction } from './Progress'
import { DraftPreview } from './DraftPreview'
import { Room, LinkRow } from './Room'

const SharedProjects = lazy(() => import('./Team').then((m) => ({ default: m.SharedProjects })))
const TeamSummary = lazy(() => import('./Team').then((m) => ({ default: m.TeamSummary })))

export type Entry = { key: string; updatedAt: number; data: Draft; status?: Status | undefined }
type Mode = 'payments' | 'app' | 'projects' | 'templates' | 'new'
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
          orderKey: order?.key,
          status: order?.status,
          updatedAt: Math.max(row.updatedAt, order?.updatedAt ?? 0),
        },
      ]
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const latest = orders.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  const deliveries = editions.sort((a, b) => b.createdAt - a.createdAt).slice(0, 3)
  return { projects, orders, latest, deliveries }
}

export function Library({
  recover,
  selectOrder,
  mode,
  resume,
  trust,
}: {
  recover: (bundle: TrustBundle) => void
  mode: Mode
  selectOrder: (key: string, edition?: string) => void
  resume: (item: Entry, bundle?: TrustBundle) => void
  trust?: TrustBundle | undefined
}) {
  const [, refreshTime] = useState(0)
  const [library, set] = useState<Awaited<ReturnType<typeof entries>>>()
  const items = library?.projects ?? []
  const searchBox = useRef<HTMLInputElement>(null)
  const [error, fail] = useState('')
  const [query, search] = useState('')
  const [filter, change] = useState('All')
  const [preview, setPreview] = useState('')
  const [confirmDelete, setConfirmDelete] = useState('')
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
  if (current)
    return (
      <Sketch
        key={current.key + ':' + current.updatedAt}
        entry={current}
        resume={resume}
        trust={trust}
        reopen={open}
        close={() => {
          if (mode === 'projects') open(undefined)
          else location.hash = 'projects'
        }}
      />
    )
  if (!library && !error)
    return (
      <PageSkeleton
        variant={mode === 'payments' ? 'panel' : 'projects'}
        label="Opening saved projects…"
      />
    )
  if (mode === 'payments')
    return (
      <>
        <StudioHeading title="Payment history" actions={
          <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#projects">Back to projects</a>
        }>
          <p>Review testnet payments and deliveries saved on this device. Stellar testnet uses test funds.</p>
        </StudioHeading>
        <section className="room" aria-label="Saved orders">
          {error ? <p role="alert" className="sp-alert sp-alert-fail">{error}</p> :
            !library?.orders.length ? (
              <div className="studio-empty">
                <IconFile />
                <strong>No orders on this device</strong>
                <p>Once your musicians approve the terms, you can review the payment here.</p>
                <a className="fc-btn fc-btn-primary" href="#new">New project</a>
              </div>
            ) : library.orders.map(order => {
              const item = items.find(p => p.orderKey === order.key)
              return (
                <LinkRow key={order.key} href="#workspace" icon={<IconFile />}
                  onOpen={() => selectOrder(order.key)}
                  title={(item?.data.title || 'Order') + ' · ' + order.purchase.orderId.slice(0, 12)}
                  detail={new Date(order.updatedAt).toLocaleDateString() + ' · ' + labels[order.status] + ' · ' + orderAction[order.status]}
                />
              )
            })}
          <details className="payment-recovery">
            <summary>Recover an order from files</summary>
            <p className="room-note">Confirm the original team first, then import your recovery file. Check the existing transaction before paying again.</p>
            <TrustSetup guided onOpen={recover} />
          </details>
        </section>
      </>
    )

  const now = Date.now()
  const latest = library?.latest
  const term = query.trim().toLowerCase()
  const list = items.flatMap((item) => {
    if (item.key.startsWith('template/') !== (mode === 'templates')) return []
    const people = item.data.project.people
    if (![item.data.title || 'Untitled campaign', people?.client, people?.producer,
      ...(people?.musicians.map(person => person.name) ?? [])]
      .some(name => name?.toLowerCase().includes(term))) return []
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
            {item.data.project.people?.client && <p className="sp-field-hint">{item.data.project.people.client}</p>}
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
        <div className="project-actions flex gap-2 flex-wrap">
          {mode === 'projects' && item.key.startsWith('local/') &&
            item.data.digests.length === 3 && item.data.digests.every(Boolean) && (
              <button type="button" className="fc-btn fc-btn-secondary"
                aria-expanded={preview === item.key}
                onClick={() => setPreview(preview === item.key ? '' : item.key)}>
                {preview === item.key ? 'Close preview' : 'Preview mix'}
              </button>
            )}
          {!item.status && (
            confirmDelete === item.key ? (
              <>
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary"
                  onClick={() => {
                    setConfirmDelete('')
                    void db.projects.delete(item.key)
                  }}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost"
                  onClick={() => setConfirmDelete('')}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="fc-btn fc-btn-ghost"
                aria-label={'Delete ' + (item.data.title || 'Untitled campaign')}
                onClick={() => setConfirmDelete(item.key)}
              >
                <IconTrash size={14} />
                Delete
              </button>
            )
          )}
          {mode !== 'templates' && (
            <button className="fc-btn fc-btn-ghost" onClick={() => open(duplicate(item))}>
              Duplicate
            </button>
          )}
          <button
            className="fc-btn fc-btn-primary"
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
        {preview === item.key && <DraftPreview key={item.updatedAt} draft={item.data} />}
      </div>
    )
  })
  if (mode === 'app')
    return (
      <Room
        returning={
          !!(principal || items.length || latest || activity.request || activity.verification || error)
        }
        inbox={principal && (
          <Suspense fallback={<ListRowsSkeleton rows={1} compact thumb={false} label="Checking team requests…" />}>
            <TeamSummary />
          </Suspense>
        )}
        recent={
          <>
            {error && <p role="alert" className="sp-alert sp-alert-fail mt-3">{error}</p>}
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
                <a className="fc-btn fc-btn-secondary fc-btn-sm mt-3" href="#projects">
                  All projects
                  <IconArrowRight size={14} />
                </a>
              </>
            )}
            {latest && (
              <>
                <h2>{latest.status === 'ready' ? 'Latest delivery preparation' : 'Latest payment update'}</h2>
                <LinkRow
                  href="#workspace"
                  onOpen={() => selectOrder(latest.key)}
                  title={
                    labels[latest.status] +
                    ' · ' +
                    latest.purchase.orderId.slice(0, 8) +
                    '…' +
                    latest.purchase.orderId.slice(-8)
                  }
                  detail={orderAction[latest.status] + ' Open this order.'}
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
                    onOpen={() => selectOrder(edition.orderKey, edition.digest)}
                    href="#workspace"
                    icon={<IconFile />}
                    title={'Edition ' + edition.digest.slice(0, 16)}
                    detail={
                      new Date(edition.createdAt).toLocaleString() +
                      ' · Recheck the order to review this edition. Saving does not confirm receipt.'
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
  if (mode === 'templates')
    return (
      <>
        <StudioHeading title="Library">
          <p>Start a campaign, prepare a handoff or explore a licensed mix.</p>
        </StudioHeading>
        <section className="studio-home">
          {error && <p role="alert" className="sp-alert sp-alert-fail">{error}</p>}
          {!!rows.length && (
            <section className="room home-recent">
              <h2>Your templates</h2>
              {rows}
            </section>
          )}
          <div className="room home-task-heading"><h2>Start with a template</h2></div>
          <div className="home-tasks">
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
              href="#templates/musician"
              title="Contributor request"
              icon={<IconKey />}
              detail="Write instructions for a musician to review and sign their part."
            />
            <LinkRow
              href="#templates/client"
              title="Client delivery"
              icon={<IconShieldCheck />}
              detail="Prepare a personalized verification checklist for a client."
            />
            <aside className="library-examples" aria-label="Example recordings">
              <SoundField scene="review" />
              <a href="#listen">
                <div>
                  <strong>Guided comparison</strong>
                  <p>Hear two mixes and check which license applies.</p>
                </div>
                <IconArrowRight />
              </a>
              <a href="#examples">
                <div>
                  <strong>Examples</strong>
                  <p>Download WAVs, briefs and historical testnet evidence.</p>
                </div>
                <IconArrowRight />
              </a>
            </aside>
          </div>
          {!rows.length && !error && (
            <section className="room home-recent">
              <h2>Your templates</h2>
              <p className="room-note">
                Choose “Save as template” in a draft to reuse your recordings and arrangement.
                Each project starts with fresh IDs and approvals.
              </p>
            </section>
          )}
        </section>
      </>
    )
  const hasLocalProjects = items.some((x) => !x.key.startsWith('template/'))
  return (
    <>
      <StudioHeading
        title={principal ? 'Projects' : 'Projects on this device'}
        actions={
          <>
            <a className="fc-btn fc-btn-secondary" href="#templates">
              <IconFolder size={15} /> Library
            </a>
            <a className="fc-btn fc-btn-primary" href="#new">
              <IconPlus size={15} /> New project
            </a>
          </>
        }
      >
        <p>Arrange your mix, collect approvals and deliver the licensed WAV. Drafts stay in this browser.</p>
      </StudioHeading>
      <div className="project-directory">
        {principal && (
          <Suspense
            fallback={
              <div className="fc-band">
                <ListRowsSkeleton rows={2} label="Checking shared projects…" />
              </div>
            }
          >
            <SharedProjects />
          </Suspense>
        )}
        <section className="room" aria-label="Local projects">
          {(principal || hasLocalProjects) && (
            <div className="project-toolbar">
              <h2>{principal ? 'Local projects' : 'Saved projects'}</h2>
              {hasLocalProjects && (
                <div className="project-filters">
                  <input
                    ref={searchBox}
                    className="sp-input"
                    aria-label="Find project"
                    type="search"
                    placeholder="Project, client or musician"
                    value={query}
                    onChange={(e) => { setPreview(''); search(e.target.value) }}
                  />
                  <select
                    aria-label="Project status"
                    className="sp-select"
                    value={filter}
                    onChange={(e) => { setPreview(''); change(e.target.value) }}
                  >
                    {['All', 'Drafts', 'In progress'].map((x) => (
                      <option key={x} value={x}>{x === 'All' ? 'All statuses' : x}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="sp-alert sp-alert-fail">
              {error}
            </p>
          )}
          {!error &&
            !rows.length &&
            (hasLocalProjects ? (
              <div role="status" className="studio-empty">
                <strong>No projects match this search.</strong>
                <button
                  className="fc-btn fc-btn-secondary fc-btn-sm"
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
              <div className="studio-empty project-start">
                <SoundField scene="projects" />
                <strong>{principal ? 'No local projects yet' : 'Start your first project'}</strong>
                <p>Bring your drums, bass and keys as separate WAVs, or start with a saved template from the Library.</p>
              </div>
            ))}
          {rows}
        </section>
        <nav className="project-shortcuts" aria-label="Related tools">
          <a href="#payments"><IconFile size={15} /> Payment history and recovery</a>
          <a href="#editor"><IconEdit size={15} /> Edit a licensed mix</a>
          <a href="#team"><SymbolIcon name="team" /> Team and invitations</a>
        </nav>
      </div>
    </>
  )
}

function Sketch({
  entry,
  resume,
  trust,
  reopen,
  close,
}: {
  entry: Entry
  resume: (item: Entry, bundle?: TrustBundle) => void
  trust?: TrustBundle | undefined
  reopen: (item: Entry) => void
  close: () => void
}) {
  const [conflict, setConflict] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const managedSetup = !!principal && location.protocol === 'https:' && provisionedRoots().length > 0
  const [reviewOpen, showReview] = useState(false)
  const review = useRef<HTMLDivElement>(null)
  function reviewTeam() {
    if (trust || projectScope()) return void proceed(false)
    showReview(true)
    requestAnimationFrame(() => review.current?.focus())
  }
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
  const [loadingSample, setLoadingSample] = useState(false)
  const [error, fail] = useState('')
  const [message, report] = useState('')
  const revision = useRef(entry.updatedAt)
  const writes = useRef(Promise.resolve())
  const sampleAbort = useRef<AbortController | null>(null)
  useEffect(() => () => sampleAbort.current?.abort(), [])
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
  async function loadSampleStems() {
    const occupied = sources.flatMap((source, i) => source ? ['Drums', 'Bass', 'Keys'][i] : [])
    if (occupied.length && !confirm('Replace ' + occupied.join(' and ') + ' with samples and reset the arrangement? This draft will autosave.')) return
    sampleAbort.current?.abort()
    const controller = new AbortController()
    sampleAbort.current = controller
    setLoadingSample(true)
    wait(true)
    fail('')
    report('Loading sample recordings…')
    try {
      const { checkedFile } = await import('./demo/Fixtures')
      const names = ['drums.wav', 'bass.wav', 'keys.wav'] as const
      const blobs = await Promise.all(
        names.map((name) => checkedFile('audio/' + name, controller.signal)),
      )
      if (controller.signal.aborted) return
      const values = await Promise.all(
        blobs.map((item, i) => storeSource(new File([item.file], names[i]!, { type: 'audio/wav' }))),
      )
      if (controller.signal.aborted) return
      attach(values)
      save({ ...draft, digests: values.map((v) => v.digest), mix: undefined })
    } catch (e) {
      if (!controller.signal.aborted) {
        report('')
        fail(e instanceof Error ? e.message : 'Could not load sample recordings.')
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoadingSample(false)
        wait(false)
      }
    }
  }
  async function proceed(template: boolean, bundle?: TrustBundle) {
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
      } else resume({ ...entry, data: draft, updatedAt: revision.current }, bundle)
    } catch {
      fail('Could not save this draft. Check storage and reopen Projects.')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <StudioHeading
        title={step === 2 ? 'Set up your team' : step ? 'Arrange your recordings' : 'Name your campaign'}
        actions={
          <>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={close}
              disabled={busy || message === 'Saving…'}
            >
              <IconArrowLeft size={14} />
              Back to projects
            </button>
            {message === 'Saved in Templates' && <a className="sp-link-btn" href="#templates">Open Library</a>}
            {busy || message === 'Saving…' ? (
              <LoadingNote as="span" compact label={busy ? 'Preparing project…' : message} />
            ) : (
              <small role="status">{message}</small>
            )}
          </>
        }
      />
      <section className="room">
        <Progress step={step} />
        {(step > 0 || files.length > 0 || draft.title?.trim()) && (
          <div className="sp-section-nav my-3">
            <div className="fc-segmented" role="group" aria-label="Draft setup steps">
              <button type="button" aria-pressed={step === 0} onClick={() => move(0)}>
                1. Campaign
              </button>
              <button
                type="button"
                aria-pressed={step === 1}
                disabled={!draft.title?.trim()}
                onClick={() => move(1)}
              >
                2. Recordings ({files.length}/3)
              </button>
              <button
                type="button"
                aria-pressed={step === 2}
                disabled={files.length !== 3 || !draft.title?.trim()}
                onClick={() => move(2)}
              >
                3. Contributors
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {trust && <StatusBadge tone="info">{trust.policy.epoch}</StatusBadge>}
            </div>
          </div>
        )}

        {step === 2 ? (
          <>
            {managedSetup && (
              <Suspense fallback={<ListRowsSkeleton rows={2} compact label="Checking shared projects…" />}>
                <SharedProjects
                  connect={(space, project) => {
                    if (
                      !confirm(
                        'Connect this mix to the selected project? Recordings stay local until you choose to sync.',
                      )
                    )
                      return
                    const url = new URL(location.href)
                    url.search = new URLSearchParams({ space, project }).toString()
                    history.replaceState(history.state, '', url)
                    void proceed(false)
                  }}
                />
              </Suspense>
            )}
            <PeopleFields
              title={draft.title ?? ''}
              people={draft.project.people}
              setup
              onContinue={reviewTeam}
              busy={busy}
              change={(people) => save({ ...draft, project: { ...draft.project, people } })}
            />
            <div className="flex items-center flex-wrap gap-3 mt-4">
              <button type="button" className={managedSetup && !projectScope() && !trust ? 'fc-btn fc-btn-ghost' : 'fc-btn fc-btn-primary'}
                disabled={busy} onClick={reviewTeam}>
                {managedSetup && !projectScope() && !trust ? 'Import a reviewed team' : 'Review team and payouts'}
              </button>
              <button type="button" className="fc-btn fc-btn-secondary" onClick={() => move(1)}>
                <IconArrowLeft size={14} />
                Back to recordings
              </button>
            </div>
            {reviewOpen && (
              <div ref={review} tabIndex={-1} className="mt-4">
                <TrustSetup guided onOpen={bundle => void proceed(false, bundle)} />
              </div>
            )}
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
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => setRenaming(true)}
                >
                  <IconEdit size={13} />
                  Rename {draft.title}
                </button>
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  disabled={busy}
                  onClick={() => void proceed(true)}
                >
                  Save as template
                </button>
                {import.meta.env.STEMPROOF_SITE && files.length < 3 && (
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy || loadingSample}
                    onClick={() => void loadSampleStems()}
                  >
                    {loadingSample && <Spinner size={13} />}
                    {loadingSample ? 'Loading sample stems…' : 'Load sample stems'}
                  </button>
                )}
              </div>
              <button
                type="button"
                className="fc-btn fc-btn-primary fc-btn-sm"
                disabled={busy || files.length !== 3 || !draft.title?.trim()}
                onClick={() => {
                  move(2)
                  window.scrollTo(0, 0)
                }}
              >
                Set up contributors
                <IconArrowRight size={14} />
              </button>
            </div>
            <p className="sp-field-hint mb-3">
              Choose three different mono WAV files, 48 kHz, 16-bit PCM, up to 30 seconds each.
              {import.meta.env.STEMPROOF_SITE && files.length < 3
                ? ' Or load the synthetic testnet sample stems to test mixing and approvals.'
                : ''}
            </p>
            <div className="fc-console">
              <div className="stems-console-grid">
                {['Drums', 'Bass', 'Keys'].map((part, i) => (
                  <div className="stem-console-cell" key={part}>
                    <div className="stem-card-head">
                      <Instrument index={i} />
                      <div>
                        <strong>{part}</strong>
                        <span className="stem-file-label">
                          {sources[i] ? `${(sources[i]!.frames / 48000).toFixed(2)} seconds` : '48 kHz mono'}
                        </span>
                      </div>
                      <label className="fc-btn fc-btn-secondary fc-btn-sm">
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
                        {!sources[i] && <IconUpload size={13} />}
                        <span>{sources[i] ? 'Replace' : 'Choose WAV'}</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <Dialog.Root open={renaming} onOpenChange={setRenaming}>
              <Dialog.Portal>
                <Dialog.Overlay className="scrim" />
                <Dialog.Content className="inspector" aria-label="Rename project">
                  <div className="sp-modal-head">
                    <div>
                      <Dialog.Title>Rename project</Dialog.Title>
                      <Dialog.Description>
                        Update the campaign title saved in this local draft.
                      </Dialog.Description>
                    </div>
                    <Dialog.Close asChild>
                      <button
                        type="button"
                        className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                        aria-label="Close"
                      >
                        <IconX size={15} />
                      </button>
                    </Dialog.Close>
                  </div>
                  <form
                    className="mt-4"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (draft.title?.trim()) setRenaming(false)
                    }}
                  >
                    <label className="sp-field">
                      Project name
                      <input
                        required
                        autoFocus
                        maxLength={120}
                        className="sp-input"
                        value={draft.title ?? ''}
                        onChange={(e) => save({ ...draft, title: e.target.value })}
                      />
                    </label>
                    <div className="sp-modal-footer">
                      <span className="sp-field-hint">Changes save automatically</span>
                      <button
                        type="submit"
                        className="fc-btn fc-btn-primary fc-btn-sm"
                        disabled={!draft.title?.trim()}
                      >
                        Done
                      </button>
                    </div>
                  </form>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </>
        )}
        {(error || conflict) && (
          <div className="sp-alert sp-alert-fail mt-4" role="alert">
            {error}
            {conflict && (
              <>
                <p className="mt-2">
                  Reopening discards unsaved edits in this tab. You can keep them in a separate copy.
                </p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button className="fc-btn fc-btn-secondary" onClick={() => void reloadSaved()}>
                    Reopen saved project
                  </button>
                  <button
                    className="fc-btn fc-btn-secondary"
                    onClick={() => reopen(duplicate({ ...entry, data: draft }))}
                  >
                    Save edits as a copy
                  </button>
                </div>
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
