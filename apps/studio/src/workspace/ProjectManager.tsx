import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Select, IconCheck, IconChevronDown, IconCopy, IconEdit, IconPlus, IconTrash, IconX } from '@stemproof/ui'
import { RecordingCover } from '../catalog/RecordingCover'
import { duration } from '../timeline/units'
import { parts, type Stem } from '../catalog/api'
import {
  deleteProject, projects, recoverySnapshots, saveVersion, versions,
  type MixVersion, type Project, type RecoverySnapshot,
} from './store'
import './projects.css'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const ghost = 'fc-btn fc-btn-ghost fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'

function Comparison({ left, right, catalog }: { left: MixVersion; right: MixVersion | Project; catalog: Stem[] }) {
  const rows = (v: MixVersion | Project) => [
    v.clientName, v.campaignName, v.validFrom.replace('T', ' '), v.validUntil.replace('T', ' '),
    v.recutsAllowed ? 'Allowed' : 'Locked', v.arrangement.masterFrames + ' frames',
    ...v.arrangement.tracks.map((track, i) => {
      const stem = catalog.find(s => s.id === v.stemIds[i])
      return [
        stem?.title ?? v.stemIds[i]?.slice(0, 10),
        Math.round(track.gainQ16 * 100 / 65536) + '%' + (track.mute ? ' · Muted' : ''),
        'Trim ' + track.inFrame + '–' + track.outFrame, 'Start ' + track.startFrame,
      ].join('\n')
    }),
  ]
  const a = rows(left), b = rows(right)
  return <table className="pw-compare">
    <caption>Mix comparison · Times in UTC, edits in frames</caption>
    <thead><tr><th>Setting</th><th>{left.label}</th><th>{'label' in right ? right.label : 'Draft'}</th></tr></thead>
    <tbody>{['Client', 'Campaign', 'Starts', 'Ends', 'Recuts', 'Length', ...parts].map((name, i) =>
      <tr key={name} className={a[i] !== b[i] ? 'pw-changed' : ''}>
        <th scope="row">{name}</th><td>{a[i]}</td><td>{b[i]}</td>
      </tr>)}</tbody>
  </table>
}

type Props = {
  close: () => void
  project: Project
  catalog: Stem[]
  onCreate: (title: string) => Promise<void>
  onOpen: (next: Project) => Promise<void>
  onRename: (title: string) => Promise<void>
  onDuplicate: (title: string) => Promise<void>
  onRestoreVersion: (version: MixVersion) => Promise<void>
  onRestoreSnapshot: (snapshot: RecoverySnapshot) => Promise<void>
}

export function ProjectManager({
  close, project, catalog, onCreate, onOpen, onRename, onDuplicate, onRestoreVersion, onRestoreSnapshot,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<Project[]>([])
  const [history, setHistory] = useState<MixVersion[]>([])
  const [snapshots, setSnapshots] = useState<RecoverySnapshot[]>([])
  const [label, setLabel] = useState('')
  const [compare, setCompare] = useState('')
  const [against, setAgainst] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<'rename' | 'create' | 'duplicate' | 'delete'>()
  const [browsing, browse] = useState(false)
  const [query, search] = useState('')
  const switcher = useRef<HTMLButtonElement>(null)
  const activeRow = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const comparison = useRef<HTMLSelectElement>(null)
  const term = query.trim().toLowerCase()
  const matches = items.filter(p => [p.title, p.clientName, p.campaignName].some(text => text.toLowerCase().includes(term)))
  const selected = history.find(v => v.id === compare)
  const other = items.find(p => p.id !== project.id)
  const missing = (p: Pick<Project, 'stemIds'>) => p.stemIds.some((id, slot) =>
    !catalog.some(s => s.id === id && s.grant.slot === slot && s.active !== false))

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    if (compare) {
      comparison.current?.focus({ preventScroll: true })
      comparison.current?.closest('label')?.scrollIntoView({ block: 'start' })
    }
  }, [compare])
  useEffect(() => {
    let current = true
    setCompare('')
    setLabel('')
    void Promise.all([projects(), versions(project.id), recoverySnapshots(project.id)])
      .then(([all, saved, backups]) => {
        if (current) { setItems(all); setHistory(saved); setSnapshots(backups) }
      }).catch(() => { if (current) fail('Could not read projects. Check browser storage.') })
    return () => { current = false }
  }, [project.id])

  async function run(task: () => Promise<void>) {
    fail('')
    setBusy(true)
    try { await task() }
    catch (e) { fail(e instanceof Error ? e.message : 'Could not save. Check browser storage.') }
    finally { setBusy(false) }
  }

  function cancelAction() {
    setAction(undefined)
    fail('')
    requestAnimationFrame(() => title.current?.focus())
  }

  function toggleList() {
    browse(!browsing)
    requestAnimationFrame(() => {
      if (browsing) switcher.current?.focus()
      else activeRow.current?.focus()
    })
  }

  function open(next: Project) {
    if (next.id === project.id) close()
    else void run(async () => { await onOpen(next); close() })
  }

  return <dialog ref={dialog} aria-label="Projects" className="project-picker"
    onCancel={e => {
      e.preventDefault()
      if (busy) return
      if (action) cancelAction()
      else if (browsing && switcher.current?.offsetWidth) toggleList()
      else close()
    }}>
    <header>
      <h2>Projects</h2>
      <button aria-label="Close projects" disabled={busy} className={ghost} onClick={close}><IconX size={18} /></button>
    </header>
    {error && <p role="alert">{error}</p>}
    <div inert={busy} aria-busy={busy} className="project-body" data-browsing={browsing}>
      <div className="project-list">
          <a className={secondary} onClick={close} href="#studio?mode=arrange&projects">Mix projects</a>
        <button className={secondary} onClick={() => {
          fail('')
          browse(false)
          setAction('create')
        }}><IconPlus size={16} />New project</button>
        {items.length > 6 && <input type="search" className="sp-input" placeholder="Find a project"
          aria-label="Find a project" value={query} onChange={e => search(e.target.value)} />}
        <div className="project-rows" role="group" aria-label="Open project">
          {matches.map(p => {
            const current = p.id === project.id
            const missingStem = missing(p)
            return <button key={p.id} ref={current ? activeRow : undefined} aria-current={current} title={p.title}
              aria-label={(current ? 'Current project · ' : 'Open project · ') + p.title + (missingStem ? ' · recording unavailable' : '')}
              onClick={() => open(p)}>
              <span className="project-art" aria-hidden="true">
                {p.stemIds.map((id, slot) => {
                  const stem = catalog.find(s => s.id === id && s.grant.slot === slot && s.active !== false)
                  return stem && <RecordingCover key={id + slot} stem={stem} />
                })}
              </span>
              <span><strong>{p.title}</strong>
                <small>{current ? 'Current mix' : p.campaignName || new Date(p.updatedAt).toLocaleDateString()}
                  {missingStem && ' · Recording unavailable'}</small>
              </span>
              {current && <IconCheck size={15} />}
            </button>
          })}
          {term && !matches.length && <p className="sp-field-hint">No matching projects.</p>}
        </div>
        <p className="sp-field-hint">Wallet projects sync automatically. Guest drafts stay on this device.</p>
      </div>
      <section className="project-detail" key={project.id}>
        <div className="project-mobile">
          <button className={secondary} ref={switcher} onClick={toggleList} disabled={!!action}>
            {browsing ? 'Back to mix details' : 'Switch project'}<IconChevronDown size={14} />
          </button>
          {!browsing && !action && <button className={ghost} onClick={() => setAction('create')}><IconPlus size={15} />New project</button>}
        </div>
        <div className="project-content">
          <div className="project-title">
            <h3 ref={title} tabIndex={-1} title={project.title}>
              {action === 'create' ? 'New project' : action === 'duplicate' ? 'Duplicate project' : project.title}
            </h3>
            {!action && <div>
              <button className={ghost} aria-label="Rename project" title="Rename project" onClick={() => setAction('rename')}><IconEdit size={16} /></button>
              <button className={ghost} aria-label="Duplicate project" title="Duplicate project" onClick={() => setAction('duplicate')}><IconCopy size={16} /></button>
              {other && <button className={ghost} aria-label="Delete project" title="Delete project" onClick={() => setAction('delete')}><IconTrash size={16} /></button>}
            </div>}
          </div>
          {action === 'delete' && other ? <div className="project-edit">
            <p>Delete this project and its saved versions, including synced copies? Purchases stay in your library.</p>
            <div className="sg-row">
              <button className={secondary} autoFocus onClick={cancelAction}>Cancel</button>
              <button className={secondary} onClick={() => void run(async () => {
                await onOpen(other)
                await deleteProject(project.id)
                close()
              })}>Confirm deletion</button>
            </div>
          </div> : action && <form key={action} className="project-edit" onSubmit={e => {
            e.preventDefault()
            const name = String(new FormData(e.currentTarget).get('title')).trim()
            if (!name) return
            void run(async () => {
              if (action === 'rename') {
                await onRename(name)
                setItems(all => all.map(p => p.id === project.id ? { ...p, title: name } : p))
                cancelAction()
              } else {
                if (action === 'create') await onCreate(name)
                else await onDuplicate(name)
                close()
              }
            })
          }}>
            <label>Project name<input autoFocus className="sp-input" name="title" maxLength={110} required pattern=".*\S.*"
              onFocus={e => e.currentTarget.select()}
              defaultValue={action === 'create' ? '' : action === 'duplicate' ? project.title.slice(0, 105) + ' copy' : project.title} /></label>
            {action !== 'rename' && <p className="sp-field-hint">{action === 'create'
              ? 'Keep these recordings and start with fresh levels and a blank brief.'
              : 'Copy the mix and brief without versions or purchases.'}</p>}
            <div className="sg-row">
              <button className={primary}>{action === 'create' ? 'Create' : action === 'duplicate' ? 'Duplicate' : 'Rename'}</button>
              <button type="button" className={ghost} onClick={cancelAction}>Cancel</button>
            </div>
          </form>}
          {!action && <>
            <div className="draft-mix">
              <div className="project-caption">
                <span>{[project.clientName, project.campaignName].filter(Boolean).join(' / ') || 'Current mix'}</span>
                <span className="sp-mono">{duration(project.arrangement.masterFrames)}</span>
              </div>
              {project.arrangement.tracks.map((track, i) => {
                const stem = catalog.find(s => s.id === project.stemIds[i] && s.grant.slot === i && s.active !== false)
                const length = project.arrangement.masterFrames
                return <div key={i} className="draft-part" data-slot={i}>
                  {stem ? <RecordingCover stem={stem} /> : <span />}
                  <span>{stem?.title ?? 'Unavailable · ' + parts[i]}</span>
                  <span className="draft-span" aria-hidden="true">
                    <span style={{
                      marginLeft: track.startFrame / length * 100 + '%',
                      width: (track.outFrame - track.inFrame) / length * 100 + '%',
                      opacity: track.mute ? .25 : 1,
                    }} />
                  </span>
                  <span>{track.mute ? 'Muted' : Math.round(track.gainQ16 * 100 / 65536) + '%'}</span>
                </div>
              })}
            </div>
            <h4>Version history</h4>
            <form className="pw-inline" onSubmit={e => {
              e.preventDefault()
              void run(async () => {
                await saveVersion(project, label)
                setHistory(await versions(project.id))
                setLabel('')
              })
            }}>
              <input aria-label="Version name" placeholder="Name this version" className="sp-input" required maxLength={80} value={label} onChange={e => setLabel(e.target.value)} />
              <button className={primary} disabled={!label.trim()}>Save version</button>
            </form>
            {!history.length && <p className="sp-field-hint">Save the current mix and brief to restore them later.</p>}
            <ol className="pw-history">{history.map(v => <li key={v.id}>
              <div><strong>{v.label}</strong>
                <p className="sp-field-hint">V{v.versionNumber} · {new Date(v.createdAt).toLocaleString()}</p>
              </div>
              <div className="sg-row">
                <button className={ghost} aria-label={'Compare ' + v.label} aria-expanded={compare === v.id}
                  onClick={() => { setCompare(compare === v.id ? '' : v.id); setAgainst(history.find(h => h.id !== v.id)?.id ?? '') }}>Compare</button>
                <button className={secondary} aria-label={'Restore ' + v.label} onClick={() => void run(async () => {
                  await onRestoreVersion(v)
                  close()
                })}>Restore</button>
              </div>
            </li>)}</ol>
            {!!snapshots.length && <>
              <h4>Recovery snapshots</h4>
              <p className="sp-field-hint">Saved automatically before restoring a version or snapshot.</p>
              <ol className="pw-history pw-recovery-snapshots">{snapshots.map(snapshot => <li key={snapshot.id}>
                <div><strong>{snapshot.label}</strong>
                  <p className="sp-field-hint">{new Date(snapshot.createdAt).toLocaleString()}</p>
                </div>
                <button className={secondary} aria-label={'Restore recovery snapshot from ' + new Date(snapshot.createdAt).toLocaleString()}
                  onClick={() => void run(async () => {
                    await onRestoreSnapshot(snapshot)
                    close()
                  })}>Restore</button>
              </li>)}</ol>
            </>}
            {selected && <>
              <label>Compare {selected.label} with
                <Select ref={comparison} value={against} onChange={e => setAgainst(e.target.value)}>
                  <option value="">Current draft</option>
                  {history.filter(v => v.id !== compare).map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
                </Select>
              </label>
              <Comparison left={selected} right={history.find(v => v.id === against) ?? project} catalog={catalog} />
            </>}
          </>}
        </div>
      </section>
    </div>
  </dialog>
}
