import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IconX } from '@stemproof/ui'
import { RecordingCover } from '../catalog/RecordingCover'
import { duration } from '../timeline/units'
import { parts, type Stem } from '../catalog/api'
import { deleteProject, draftOf, newProject, projects, saveVersion, versions, type MixVersion, type Project } from './store'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const ghost = 'fc-btn fc-btn-ghost fc-btn-sm'
const close = () => { location.hash = 'studio' }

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
  project: Project
  catalog: Stem[]
  onCreate: (title: string) => Promise<void>
  onSelect: (next: Project) => Promise<void>
}

export function ProjectManager({ project, catalog, onCreate, onSelect }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<Project[]>([])
  const [history, setHistory] = useState<MixVersion[]>([])
  const [label, setLabel] = useState('')
  const [compare, setCompare] = useState('')
  const [against, setAgainst] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [creating, setCreating] = useState(false)
  const selected = history.find(v => v.id === compare)
  const other = items.find(p => p.id !== project.id)

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    let current = true
    setCompare('')
    setCreating(false)
    setConfirm(false)
    setLabel('')
    void Promise.all([projects(), versions(project.id)]).then(([all, saved]) => {
      if (current) { setItems(all); setHistory(saved) }
    }).catch(() => fail('Could not read projects. Check browser storage.'))
    return () => { current = false }
  }, [project.id, project.title])

  async function run(task: () => Promise<void>) {
    fail('')
    setBusy(true)
    try { await task() }
    catch (e) { fail(e instanceof Error ? e.message : 'Could not save. Check browser storage.') }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} aria-label="Projects" className="fc-drawer pw-drawer" onCancel={e => { e.preventDefault(); close() }}>
    <div className="sg-row md-heading">
      <h2>Projects</h2>
      <button aria-label="Close projects" className={ghost} onClick={close}><IconX size={17} /></button>
    </div>
    <p className="sp-field-hint">Drafts and versions stay in this browser.</p>
    {error && <p role="alert">{error}</p>}
    <fieldset disabled={busy} className="sg-form" key={project.id}>
      <div className="draft-mix">
        <div className="sg-row md-heading">
          <strong>{project.title}</strong>
          <span className="sp-mono">{duration(project.arrangement.masterFrames)}</span>
        </div>
        {project.arrangement.tracks.map((track, i) => {
          const stem = catalog.find(s => s.id === project.stemIds[i])
          const length = project.arrangement.masterFrames
          return <div key={i} className="draft-part" data-slot={i}>
            {stem ? <RecordingCover stem={stem} /> : <span />}
            <span>{stem?.title ?? parts[i]}</span>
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
      <div className="pw-inline">
        <label>Switch project
          <select className="sp-select" value={project.id} onChange={e => {
            const next = items.find(p => p.id === e.target.value)
            if (next) void run(() => onSelect(next))
          }}>
            {items.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <button className={secondary} onClick={() => { setConfirm(false); setCreating(!creating) }}>
          {creating ? 'Cancel' : 'New project'}
        </button>
      </div>
      <form key={String(creating)} className="pw-inline" onSubmit={e => {
        e.preventDefault()
        const title = String(new FormData(e.currentTarget).get('title')).trim()
        if (title) void run(() => creating ? onCreate(title) : onSelect({ ...project, title }))
      }}>
        <label>Project name<input className="sp-input" name="title" autoFocus={creating} required pattern=".*\S.*" maxLength={110} defaultValue={creating ? '' : project.title} /></label>
        <button className={secondary}>{creating ? 'Create' : 'Rename'}</button>
      </form>
      {creating ? <p className="sp-field-hint">Start with these stems, reset the mix and clear the client and campaign.</p> : <div className="sg-row">
        <button className={secondary} onClick={() => void run(() => onSelect(newProject(project.title + ' copy', project)))}>
          Duplicate
        </button>
        {other && <button className={ghost} onClick={() => setConfirm(!confirm)}>{confirm ? 'Cancel' : 'Delete project'}</button>}
      </div>}
      {confirm && other && <div className="sg-row">
        <p>Delete {project.title} and its saved versions? Purchases stay in your library.</p>
        <button className={secondary} onClick={() => void run(async () => {
          await onSelect(other)
          await deleteProject(project.id)
          setItems(await projects())
        })}>Confirm deletion</button>
      </div>}
      <h3>Version history</h3>
      <form className="pw-inline" onSubmit={e => {
        e.preventDefault()
        void run(async () => {
          await saveVersion(project, label)
          setHistory(await versions(project.id))
          setLabel('')
        })
      }}>
        <label>Version name<input className="sp-input" required maxLength={80} value={label} onChange={e => setLabel(e.target.value)} /></label>
        <button className="fc-btn fc-btn-primary fc-btn-sm" disabled={!label.trim()}>Save version</button>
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
            await onSelect({ ...project, ...draftOf(v) })
            close()
          })}>Restore</button>
        </div>
      </li>)}</ol>
      {selected && <>
        <label>Compare {selected.label} with
          <select className="sp-select" value={against} onChange={e => setAgainst(e.target.value)}>
            <option value="">Current draft</option>
            {history.filter(v => v.id !== compare).map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
        <Comparison left={selected} right={history.find(v => v.id === against) ?? project} catalog={catalog} />
      </>}
    </fieldset>
  </dialog>
}
