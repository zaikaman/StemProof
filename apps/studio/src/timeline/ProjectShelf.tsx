import {mixerKey} from '@stemproof/ui'
import { registerDraft } from '../workspace/flush'
import { newBriefIds } from '../catalog/brief'
import { versionChanges } from './versionStatus'
import { Overview } from './Overview'
import { useEffect, useRef, useState } from 'react'
import { ActionDialog, Dialog, IconFolder, IconX, IconDownload, IconUpload, Pagination, SleevePrint, usePagination } from '@stemproof/ui'
import { RecordingStorage } from './RecordingStorage'
import { fresh, removeMix, list, read, projectWriter, ProjectConflict, importProject, exportProject, type Project, type Stored } from './projects'
import { getLimits, duration, type Session } from '../audio/arrange'

const button = 'fc-btn fc-btn-sm fc-btn-secondary'
type Entry = Pick<Project, 'session' | 'selected'> & { licensing?: Project['licensing'] }

const seconds = (frames: number) => Number((frames / 48000).toFixed(6)) + ' s'

function MixComparison({ mix, label, span = 0 }: { mix: Project | Stored; label: string; span?: number }) {
  const { session, licensing } = mix
  return (
    <div className="ar-comparison">
      <strong>{label} · {mix.name || 'Untitled mix'}</strong>
      <Overview session={session} span={span} />
      <span>
        {session.tracks.length} {session.tracks.length === 1 ? 'track' : 'tracks'} ·{' '}
        {session.clips.length} {session.clips.length === 1 ? 'clip' : 'clips'} ·{' '}
        {(duration(session) / 48000).toFixed(2)} s
      </span>
      <span>{session.sources.map(s => s.name).join(', ') || 'No recordings'}</span>
      {session.tracks.map((t, i) => <span key={i}>
        {t.label || 'Track ' + (i+1)} · {t.mute ? 'Muted' : Math.round(t.gain * 100 / getLimits().unity) + '%'} · Pan {Math.round(t.pan * 100 / getLimits().pan)}%
      </span>)}
      {session.clips.map((c, i) => <span key={i}>
        {session.sources[c.source]?.name} · Track {c.track + 1} · Start {seconds(c.start)} · Trim {seconds(c.from)}–{seconds(c.to)}
        {c.fadeIn ? ' · Fade in ' + seconds(c.fadeIn) : ''}
        {c.fadeOut ? ' · Fade out ' + seconds(c.fadeOut) : ''}
      </span>)}
      <span>{licensing?.brief?.label || 'Manual brief'} · {licensing?.brief?.useAt || licensing?.useAt
        ? new Date(Number(licensing.brief?.useAt ?? licensing.useAt)*1000).toISOString() : 'License start'}</span>
      {(licensing?.client || licensing?.campaign) && (
        <span>Client {licensing.client || 'unset'} · Campaign {licensing.campaign || 'unset'}</span>
      )}
    </div>
  )
}

function VersionComparison({ version, versions, draft }: { version: Stored; versions: Stored[]; draft: Project }) {
  const [other, choose] = useState('')
  const target = versions.find(v => v.id === other)
  const span = Math.max(duration(version.session), duration((target ?? draft).session))
  return <div className="ar-storage">
    <label>Compare against
      <select className="sp-input" value={target?.id ?? ''} onChange={e => choose(e.target.value)}>
        <option value="">Current draft</option>
        {versions.filter(v => v.id !== version.id).map(v =>
          <option key={v.id} value={v.id}>{v.name} · {new Date(v.updated).toLocaleString()}</option>)}
      </select>
    </label>
    <p>Both timelines run from 0 to {seconds(span)}.</p>
    <div className="ar-comparisons">
      <MixComparison mix={version} span={span} label="Saved" />
      <MixComparison mix={target ?? draft} span={span} label={target ? 'Saved' : 'Draft'} />
    </div>
  </div>
}

export type VersionInfo = {
  status: (row: Stored) => string
  refresh?: (() => Promise<void>) | undefined
}
export function useProject(active: boolean, busy: boolean, invalidate: () => void, info?: VersionInfo) {
  const [project, set] = useState(fresh)
  const writer = useRef(projectWriter())
  const [conflict, setConflict] = useState<Stored | 'deleted'>()
  const [ready, loaded] = useState(false)
  const [dirty, mark] = useState(false)
  const [failure, fail] = useState(false)
  const [error, report] = useState('')
  const [rows, show] = useState<Awaited<ReturnType<typeof list>>>([])
  const [open, toggle] = useState(false)
  const [label, nameVersion] = useState('')
  const [compare, compareWith] = useState('')
  const [deletingProject, setDeletingProject] = useState(false)
  const [deletingVersionId, setDeletingVersionId] = useState<string | null>(null)
  const [refreshed, setRefreshed] = useState(false)
  const [working, wait] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const comparison = useRef<HTMLElement>(null)
  useEffect(() => {
    if (conflict && open && !working) comparison.current?.focus()
  }, [conflict, open, working])
  const past = useRef<Entry[]>([])
  const future = useRef<Entry[]>([])
  const { session, selected } = project
  const lastEdit = useRef(0)
  useEffect(() => {
    if (!active || ready) return
    let current = true
    read()
      .then((p) => {
        if (current && p) {
          writer.current = projectWriter(p.revision)
          set(p.project)
        }
      })
      .catch(() => {
        if (current) fail(true)
      })
      .finally(() => {
        if (current) loaded(true)
      })
    return () => {
      current = false
    }
  }, [active, ready])
  async function save(version = '', candidate = project, signal?: AbortSignal) {
    const write = writer.current
    try {
      await write(candidate, version, signal)
    } catch (e) {
      if (write === writer.current && e instanceof ProjectConflict) {
        setConflict(e.newer ?? 'deleted')
        mark(true)
        report('')
        toggle(true)
      }
      throw e
    }
  }
  useEffect(() => {
    if (!ready || !dirty || conflict || working) return
    let current = true
    let writing: Promise<void> | undefined
    const flush = () => writing ??= save().then(() => {
      if (current) {
        mark(false)
        fail(false)
      }
    }).catch(e => {
      if (current && !(e instanceof ProjectConflict)) fail(true)
      throw e
    })
    const unregister = registerDraft(flush)
    const task = setTimeout(() => void flush().catch(() => {}), 100)
    return () => {
      unregister()
      current = false
      clearTimeout(task)
    }
  }, [project, ready, dirty, conflict, working])
  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function change(patch: Partial<Project>) {
    mark(true)
    set((p) => ({ ...p, ...patch }))
  }
  function update(next: Session, index = selected, licensing?: Project['licensing'], separate = false) {
    const now = performance.now()
    if (
      separate || licensing || !past.current.length ||
      now - lastEdit.current > 350 ||
      next.clips !== session.clips ||
      next.sources !== session.sources
    ) {
      past.current.push({ session, selected, ...(licensing && { licensing: project.licensing }) })
      if (past.current.length > 60) past.current.shift()
    }
    lastEdit.current = separate ? -Infinity : now
    future.current = []
    invalidate()
    change({ session: next, selected: index, ...(licensing && { licensing }) })
  }
  function travel(back: boolean) {
    const target = (back ? past : future).current.pop()
    if (!target) return
    ;(back ? future : past).current.push({
      session, selected, ...(target.licensing && { licensing: project.licensing }),
    })
    lastEdit.current = 0
    invalidate()
    change(target)
  }
  useEffect(() => {
    if (!active || busy || open || working) return
    function keys(e: KeyboardEvent) {
      const action=mixerKey(e)
      if(action==='Undo'||action==='Redo'){
        e.preventDefault()
        travel(action==='Undo')
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  async function run(task: () => Promise<void>) {
    wait(true)
    report('')
    try {
      await task()
    } catch (e) {
      if (!(e instanceof ProjectConflict)) report(e instanceof Error ? e.message : 'Could not open local projects.')
    } finally {
      wait(false)
    }
  }
  function adopt(next: Project, write: ReturnType<typeof projectWriter>) {
    show([])
    nameVersion('')
    compareWith('')
    setDeletingProject(false)
    setDeletingVersionId(null)
    writer.current = write
    past.current = []
    future.current = []
    invalidate()
    set(next)
    mark(false)
    fail(false)
    setConflict(undefined)
    toggle(false)
  }
  async function create(next: Project, signal?: AbortSignal) {
    const write = projectWriter()
    await write(next, '', signal)
    adopt(next, write)
  }
  async function switchTo(next: Project, signal?: AbortSignal) {
    if (dirty) await save()
    signal?.throwIfAborted()
    await create(next, signal)
  }
  async function load(id: string) {
    const saved = await read(id, true)
    if (!saved) throw Error('Project unavailable.')
    adopt(saved.project, projectWriter(saved.revision))
  }
  async function refresh() {
    show(await list())
  }
  useEffect(() => {
    const requested = new URLSearchParams(location.hash.split('?')[1]).get('project')
    if (active && ready && requested) {
      history.replaceState(history.state, '', '#studio')
      if (requested === project.id) return
      void run(async () => {
        toggle(true)
        await refresh()
        if (conflict) return
        if (dirty) await save()
        await load(requested)
      })
    }
    if (active && ready && new URLSearchParams(location.hash.split('?')[1]).has('projects')) {
      history.replaceState(history.state, '', '#studio')
      toggle(true)
      void run(refresh)
    }
    if (!active) toggle(false)
  }, [active, ready])
  const versions = rows.filter((r) => r.parent === project.id)
  const otherProjects = rows.filter((r) => !r.parent && r.id !== project.id)
  const versionsPage = usePagination(versions, { defaultPageSize: 6, resetKey: project.id })
  const othersPage = usePagination(otherProjects, { defaultPageSize: 6, resetKey: project.id })
  const controls = (
    <>
      <button
        data-tutorial="projects"
        ref={trigger}
        className={button}
        disabled={busy || working || !ready}
        onClick={() => {
          toggle(true)
          setRefreshed(false)
          if (!conflict) void run(refresh)
        }}
      >
        <IconFolder size={15} />
        Mix projects
      </button>
      <Dialog.Root
        open={active && open}
        onOpenChange={(value) => {
          if (!working) toggle(value)
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              if (active) trigger.current?.focus()
            }}
            className="inspector inspector-wide ar-dialog"
          >
            {conflict ? (
              <>
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>{conflict === 'deleted' ? 'Another tab deleted this mix' : 'Another tab saved this mix'}</Dialog.Title>
                    <Dialog.Description>
                      {conflict === 'deleted' ? "Save a copy to keep your edits, or discard this draft." : <>Autosave is paused. Loading the newer mix discards your edits in this tab.
                      Save a copy to keep both versions.</>}
                    </Dialog.Description>
                  </div>
                  <Dialog.Close className={button} aria-label="Close"><IconX size={16} /></Dialog.Close>
                </div>
                <div className="ar-panel" inert={working}>
                  {conflict !== 'deleted' && <details>
                    <summary ref={comparison}>Compare versions</summary>
                    <div className="ar-comparisons">
                      <MixComparison mix={project} span={duration(conflict.session)} label="This tab" />
                      <MixComparison mix={conflict} span={duration(session)} label={'Saved ' + new Date(conflict.updated).toLocaleTimeString()} />
                    </div>
                    {JSON.stringify(session.tracks) !== JSON.stringify(conflict.session.tracks) && (
                      <p>Track settings differ.</p>
                    )}
                    {JSON.stringify(session.clips) !== JSON.stringify(conflict.session.clips) && (
                      <p>Clip placements or edits differ.</p>
                    )}
                  </details>}
                  {error && <p role="alert">{error}</p>}
                  <div className="ar-import">
                    <button className="fc-btn fc-btn-primary fc-btn-sm" onClick={() => void run(() =>
                      create({ ...project, id: crypto.randomUUID(), name: (project.name || 'Untitled mix').slice(0, 95) + ' copy' })
                    )}>Keep my changes as a copy</button>
                    <button className={button} onClick={() => conflict === 'deleted' ? adopt(fresh(), projectWriter()) : void run(() => load(project.id))}>
                      {conflict === 'deleted' ? 'Discard deleted draft' : 'Load newer changes'}
                    </button>
                  </div>
                </div>
              </>
            ) : (
            <>
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Mix projects</Dialog.Title>
                <Dialog.Description>
                  Download a private copy before clearing storage.
                </Dialog.Description>
              </div>
              <Dialog.Close className={button} aria-label="Close">
                <IconX size={16} />
              </Dialog.Close>
            </div>
            <div className="ar-panel" inert={working}>
              <div className="ar-project-title">
                {session.clips.length > 0 && <Overview session={session} />}
                <label>
                  Project name
                  <input
                    className="sp-input"
                    maxLength={100}
                    value={project.name}
                    onChange={(e) => change({ name: e.target.value })}
                  />
                </label>
              </div>
              <label>Version name
                <input className="sp-input" maxLength={100} placeholder={project.name || 'Untitled mix'}
                  value={label} onChange={e => nameVersion(e.target.value)} />
              </label>
              <div className="ar-import">
                <button
                  className="fc-btn fc-btn-primary fc-btn-sm"
                  disabled={!session.clips.length}
                  onClick={() =>
                    void run(async () => {
                      await save(label.trim() || project.name.trim() || 'Untitled mix')
                      nameVersion('')
                      mark(false)
                      fail(false)
                      await refresh()
                    })
                  }
                >
                  Save version
                </button>
                <button
                  className={button}
                  onClick={() =>
                    void run(() => switchTo({ ...fresh(), session, selected, name: project.name + ' copy' }))
                  }
                >
                  Duplicate
                </button>
                <ActionDialog
                  open={deletingProject}
                  onOpenChange={setDeletingProject}
                  disabled={!rows.some(r => r.id === project.id)}
                  label="Delete project"
                  title={'Delete “' + project.name + '”?'}
                  description={'Delete “' + project.name + '” and all its versions, including synced copies? Purchases and shared reviews will remain.'}
                >
                  <div className="ar-import">
                    <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-sm"
                      onClick={() => {
                        setDeletingProject(false)
                        void run(async () => {
                          await writer.current.remove(project.id)
                          adopt(fresh(), projectWriter())
                        })
                      }}
                    >
                      Delete
                    </button>
                    <button type="button" className={button} onClick={() => setDeletingProject(false)}>
                      Cancel
                    </button>
                  </div>
                </ActionDialog>
                <button className={button} onClick={() => void run(() => switchTo(fresh()))}>
                  New mix
                </button>
              </div>
              <div className="ar-import">
                <button className={button} onClick={() => exportProject(project)}>
                  <IconDownload size={15} />
                  Download project
                </button>
                <label className={'ar-file ' + button}>
                  <IconUpload size={15} />
                  Open project file
                  <input
                    type="file"
                    accept=".spmix"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file)
                        void run(async () => {
                          const next = await importProject(file).catch(() => {
                            throw Error('Cannot read this project. Choose a complete .spmix backup.')
                          })
                          await switchTo(next)
                        })
                    }}
                  />
                </label>
              </div>
              <p className="sp-field-hint">
                Project files include local audio and catalog previews. Keep them private. Purchases have separate
                encrypted backups.
              </p>
              {error && <p role="alert">{error}</p>}
              <RecordingStorage rows={rows} />
              {([
                [versions, versionsPage, 'Version history', ['version', 'versions']],
                [otherProjects, othersPage, 'Other projects', ['project', 'projects']],
              ] as const).map(
                ([group, pagedGroup, heading, itemLabel], i) =>
                  group.length > 0 && (
                    <div key={i}>
                      <h3>{heading}</h3>
                      {!i && info?.refresh && <div className="ar-import">
                        <button className={button} onClick={() => void run(async () => {
                          setRefreshed(false)
                          await info.refresh?.()
                          setRefreshed(true)
                        })}>Refresh decisions with wallet</button>
                        {refreshed && <span role="status">Review decisions and local orders refreshed.</span>}
                      </div>}
                      {pagedGroup.items.map((row, localIndex) => {
                        const index = pagedGroup.startIndex + localIndex
                        return (
                        <div key={row.id} className="ar-version-row" role="group" aria-label={row.name || 'Untitled mix'}>
                        <button
                          className="ar-snapshot"
                          onClick={() =>
                            void run(async () => {
                              if (row.parent) {
                                const p = await read(row.id)
                                if (!p) throw Error('Project unavailable.')
                                update(p.project.session, p.project.selected, p.project.licensing)
                                toggle(false)
                              } else {
                                if (dirty) await save()
                                await load(row.id)
                              }
                            })
                          }
                        >
                          <span className="ar-cover">
                            <SleevePrint id={row.session.sources[0]?.id ?? row.id} />
                          </span>
                          <span className="ar-track">
                            <strong>{row.name || 'Untitled mix'}</strong>
                            <span>
                              {new Date(row.updated).toLocaleString()} · {row.session.clips.length}{' '}
                              {row.session.clips.length === 1 ? 'clip' : 'clips'} · {(duration(row.session)/48000).toFixed(2)} s
                            </span>
                            {!i && <span>{versionChanges(row, versions[index+1])}</span>}
                            <span>
                              {!i && (info?.status(row) ?? 'Approval and license unknown offline')}
                            </span>
                          </span>
                          <Overview session={row.session} />
                          {i ? 'Open' : 'Restore'}
                        </button>
                        {!i && <>
                          <div className="ar-import">
                            <button className={button} aria-expanded={compare === row.id}
                              onClick={() => compareWith(compare === row.id ? '' : row.id)}>Compare</button>
                            <ActionDialog
                              open={deletingVersionId === row.id}
                              onOpenChange={(isOpen) => setDeletingVersionId(isOpen ? row.id : null)}
                              label="Delete version"
                              title={'Delete version “' + row.name + '”?'}
                              description={'Delete version “' + row.name + '”? The current mix will stay intact.'}
                            >
                              <div className="ar-import">
                                <button
                                  type="button"
                                  className="fc-btn fc-btn-primary fc-btn-sm"
                                  onClick={() => {
                                    setDeletingVersionId(null)
                                    void run(async () => { await removeMix(row); await refresh() })
                                  }}
                                >
                                  Delete
                                </button>
                                <button type="button" className={button} onClick={() => setDeletingVersionId(null)}>
                                  Cancel
                                </button>
                              </div>
                            </ActionDialog>
                          </div>
                          {compare === row.id && <VersionComparison version={row} versions={versions} draft={project} />}
                        </>}
                        </div>
                        )
                      })}
                      <Pagination
                        compact
                        page={pagedGroup.page}
                        pageSize={pagedGroup.pageSize}
                        totalItems={pagedGroup.totalItems}
                        onPageChange={pagedGroup.setPage}
                        label={`${heading} pagination`}
                        itemLabel={itemLabel}
                      />
                    </div>
                  ),
              )}
            </div>
            </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
  const strip = (
    <div className="ar-history">
      <strong>{project.name || 'Untitled mix'}</strong>
      <span role="status">
        {!ready ? 'Opening…' : conflict ? 'Autosave paused' : failure ? 'Storage unavailable' : dirty ? 'Saving…' : 'Saved locally'}
      </span>
      <div className="ar-history-actions">
        <button className={button} disabled={working || !past.current.length} onClick={() => travel(true)}>
          Undo
        </button>
        <button className={button} disabled={working || !future.current.length} onClick={() => travel(false)}>
          Redo
        </button>
      </div>
    </div>
  )
  return {
    licensing: project.licensing,
    setLicensing: (licensing: Project['licensing']) => {
      mark(true)
      // Preserve the same scope across edits and snapshots, even before the first purchase.
      const previous = project.licensing
      if (!licensing.brief && (!licensing.ids || licensing.client.trim() !== previous.client.trim() ||
        licensing.campaign.trim() !== previous.campaign.trim())) {
        licensing = { ...licensing, ids: newBriefIds() }
      }
      set((p) => p.id === project.id ? { ...p, licensing } : p)
    },
    canPropose: ready && !working && !conflict && !open && !failure,
    working,
    async commitProposal(next: Session, signal: AbortSignal) {
      if (working || conflict || !ready || open || failure) throw Error('Resolve the project save before applying edits.')
      wait(true)
      try {
        // Check the IndexedDB revision and persist the entire change before invalidating any approved output.
        await save('', { ...project, session: next }, signal)
        update(next, selected, undefined, true)
        mark(false)
      } finally {
        wait(false)
      }
    },
    async newProject(session: Session, name: string, useAt?: string, signal?: AbortSignal) {
      const next = fresh()
      wait(true)
      try {
        await switchTo({ ...next, session, name, licensing: { ...next.licensing, useAt } }, signal)
      } finally {
        wait(false)
      }
    },
    id: project.id,
    name: project.name,
    session,
    selected,
    ready,
    open,
    controls,
    strip,
    update,
    select: (selected: number) => change({ selected }),
    warning: conflict ? (
      <p className="sp-alert" role="alert">
        This tab has unsaved changes. Keep project audio private.{' '}
        <button className={button} onClick={() => toggle(true)}>Resolve conflict</button>{' '}
        <button className={button} onClick={() => exportProject(project)}>Download project</button>
      </p>
    ) : failure && (
      <p className="sp-alert" role="alert">
        Local storage failed. Download your project before leaving. Keep its audio private.{' '}
        <button className={button} onClick={() => exportProject(project)}>
          Download project
        </button>
      </p>
    ),
  }
}
