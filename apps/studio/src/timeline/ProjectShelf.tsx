import { Overview } from './Overview'
import { useEffect, useRef, useState } from 'react'
import { Dialog, IconFolder, IconX, IconDownload, IconUpload, SleevePrint } from '@stemproof/ui'
import { fresh, list, read, projectWriter, ProjectConflict, importProject, exportProject, type Project, type Stored } from './projects'
import { duration, type Session } from '../audio/arrange'

const button = 'fc-btn fc-btn-sm fc-btn-secondary'
type Entry = Pick<Project, 'session' | 'selected'>

function MixComparison({ mix, label }: { mix: Project | Stored; label: string }) {
  const { session, licensing } = mix
  return (
    <div className="ar-comparison">
      <strong>{label} · {mix.name || 'Untitled mix'}</strong>
      <Overview session={session} />
      <span>
        {session.tracks.length} {session.tracks.length === 1 ? 'track' : 'tracks'} ·{' '}
        {session.clips.length} {session.clips.length === 1 ? 'clip' : 'clips'} ·{' '}
        {(duration(session) / 48000).toFixed(2)} s
      </span>
      <span>{session.sources.map(s => s.name).join(', ') || 'No recordings'}</span>
      {(licensing?.client || licensing?.campaign) && (
        <span>Client {licensing.client || 'unset'} · Campaign {licensing.campaign || 'unset'}</span>
      )}
    </div>
  )
}

export function useProject(active: boolean, busy: boolean, invalidate: () => void) {
  const [project, set] = useState(fresh)
  const writer = useRef(projectWriter())
  const [conflict, setConflict] = useState<Stored>()
  const [ready, loaded] = useState(false)
  const [dirty, mark] = useState(false)
  const [failure, fail] = useState(false)
  const [error, report] = useState('')
  const [rows, show] = useState<Awaited<ReturnType<typeof list>>>([])
  const [open, toggle] = useState(false)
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
  async function save(version = false) {
    const write = writer.current
    try {
      await write(project, version)
    } catch (e) {
      if (write === writer.current && e instanceof ProjectConflict) {
        setConflict(e.newer)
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
    const task = setTimeout(
      () =>
        void save()
          .then(() => {
            if (current) {
              mark(false)
              fail(false)
            }
          })
          .catch((e) => {
            if (current && !(e instanceof ProjectConflict)) fail(true)
          }),
      100,
    )
    return () => {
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
  function update(next: Session, index = selected) {
    const now = performance.now()
    if (
      !past.current.length ||
      now - lastEdit.current > 350 ||
      next.clips !== session.clips ||
      next.sources !== session.sources
    ) {
      past.current.push({ session, selected })
      if (past.current.length > 60) past.current.shift()
    }
    lastEdit.current = now
    future.current = []
    invalidate()
    change({ session: next, selected: index })
  }
  function travel(back: boolean) {
    const target = (back ? past : future).current.pop()
    if (!target) return
    ;(back ? future : past).current.push({ session, selected })
    lastEdit.current = 0
    invalidate()
    change(target)
  }
  useEffect(() => {
    if (!active || busy || open) return
    function keys(e: KeyboardEvent) {
      if (
        !(e.ctrlKey || e.metaKey) ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable]'))
      )
        return
      const k = e.key.toLowerCase()
      if (k === 'z' || k === 'y') {
        e.preventDefault()
        travel(k === 'z' && !e.shiftKey)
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
  async function create(next: Project) {
    const write = projectWriter()
    await write(next)
    adopt(next, write)
  }
  async function switchTo(next: Project) {
    if (dirty) await save()
    await create(next)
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
    if (active && ready && location.hash.includes('mode=arrange&projects')) {
      toggle(true)
      void run(refresh)
    }
    if (!active) toggle(false)
  }, [active, ready])
  const versions = rows.filter((r) => r.parent === project.id)
  const controls = (
    <>
      <button
        ref={trigger}
        className={button}
        disabled={busy || !ready}
        onClick={() => {
          toggle(true)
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
                    <Dialog.Title>Another tab saved this mix</Dialog.Title>
                    <Dialog.Description>
                      Autosave is paused. Loading the newer mix discards your edits in this tab.
                      Save a copy to keep both versions.
                    </Dialog.Description>
                  </div>
                  <Dialog.Close className={button} aria-label="Close"><IconX size={16} /></Dialog.Close>
                </div>
                <div className="ar-panel" inert={working}>
                  <details>
                    <summary ref={comparison}>Compare versions</summary>
                    <div className="ar-comparisons">
                      <MixComparison mix={project} label="This tab" />
                      <MixComparison mix={conflict} label={'Saved ' + new Date(conflict.updated).toLocaleTimeString()} />
                    </div>
                    {JSON.stringify(session.tracks) !== JSON.stringify(conflict.session.tracks) && (
                      <p>Track settings differ.</p>
                    )}
                    {JSON.stringify(session.clips) !== JSON.stringify(conflict.session.clips) && (
                      <p>Clip placements or edits differ.</p>
                    )}
                  </details>
                  {error && <p role="alert">{error}</p>}
                  <div className="ar-import">
                    <button className="fc-btn fc-btn-primary fc-btn-sm" onClick={() => void run(() =>
                      create({ ...project, id: crypto.randomUUID(), name: (project.name || 'Untitled mix').slice(0, 95) + ' copy' })
                    )}>Keep my changes as a copy</button>
                    <button className={button} onClick={() => void run(() => load(project.id))}>
                      Load newer changes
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
                  Saved in this browser. Download a private copy before clearing storage.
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
              <div className="ar-import">
                <button
                  className="fc-btn fc-btn-primary fc-btn-sm"
                  disabled={!session.clips.length}
                  onClick={() =>
                    void run(async () => {
                      await save(true)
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
              {[versions, rows.filter((r) => !r.parent && r.id !== project.id)].map(
                (group, i) =>
                  group.length > 0 && (
                    <div key={i}>
                      <h3>{i ? 'Other projects' : 'Version history'}</h3>
                      {group.map((row) => (
                        <button
                          key={row.id}
                          className="ar-snapshot"
                          onClick={() =>
                            void run(async () => {
                              if (row.parent) {
                                const p = await read(row.id)
                                if (!p) throw Error('Project unavailable.')
                                update(p.project.session, p.project.selected)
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
                              {row.session.clips.length === 1 ? 'clip' : 'clips'}
                            </span>
                          </span>
                          <Overview session={row.session} />
                          {i ? 'Open' : 'Restore'}
                        </button>
                      ))}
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
      <button className={button} disabled={!past.current.length} onClick={() => travel(true)}>
        Undo
      </button>
      <button className={button} disabled={!future.current.length} onClick={() => travel(false)}>
        Redo
      </button>
    </div>
  )
  return {
    licensing: project.licensing,
    setLicensing: (licensing: Project['licensing']) => {
      mark(true)
      set((p) => p.id === project.id ? { ...p, licensing } : p)
    },
    newProject: (session: Session, name: string) => switchTo({ ...fresh(), session, name }),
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
        This tab has unsaved changes.{' '}
        <button className={button} onClick={() => toggle(true)}>Resolve conflict</button>{' '}
        <button className={button} onClick={() => exportProject(project)}>Download project</button>
      </p>
    ) : failure && (
      <p className="sp-alert" role="alert">
        Local storage failed. Download your project before leaving.{' '}
        <button className={button} onClick={() => exportProject(project)}>
          Download project
        </button>
      </p>
    ),
  }
}
