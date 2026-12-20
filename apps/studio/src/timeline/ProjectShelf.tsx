import { Overview } from './Overview'
import { useEffect, useRef, useState } from 'react'
import { Dialog, IconFolder, IconX, IconDownload, IconUpload, SleevePrint } from '@stemproof/ui'
import { fresh, list, read, persist, importProject, exportProject, type Project } from './projects'
import type { Session } from '../audio/arrange'

const button = 'fc-btn fc-btn-sm fc-btn-secondary'
type Entry = Pick<Project, 'session' | 'selected'>
export function useProject(active: boolean, busy: boolean, invalidate: () => void) {
  const [project, set] = useState(fresh)
  const [ready, loaded] = useState(false)
  const [dirty, mark] = useState(false)
  const [failure, fail] = useState(false)
  const [error, report] = useState('')
  const [rows, show] = useState<Awaited<ReturnType<typeof list>>>([])
  const [open, toggle] = useState(false)
  const [working, wait] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const past = useRef<Entry[]>([])
  const future = useRef<Entry[]>([])
  const { session, selected } = project
  const lastEdit = useRef(0)
  useEffect(() => {
    if (!active || ready) return
    let current = true
    read()
      .then((p) => {
        if (current && p) set(p)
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
  useEffect(() => {
    if (!ready || !dirty) return
    let current = true
    const task = setTimeout(
      () =>
        void persist(project)
          .then(() => {
            if (current) {
              mark(false)
              fail(false)
            }
          })
          .catch(() => {
            if (current) fail(true)
          }),
      100,
    )
    return () => {
      current = false
      clearTimeout(task)
    }
  }, [project, ready, dirty])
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
      report(e instanceof Error ? e.message : 'Could not open local projects.')
    } finally {
      wait(false)
    }
  }
  async function switchTo(next: Project) {
    if (dirty) await persist(project)
    past.current = []
    future.current = []
    invalidate()
    change(next)
    toggle(false)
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
          void run(refresh)
        }}
      >
        <IconFolder size={15} />
        Mix projects
      </button>
      <Dialog.Root
        open={open}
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
                      await persist(project, true)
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
                              const p = await read(row.id)
                              if (!p) throw Error('Project unavailable.')
                              if (row.parent) {
                                update(p.session, p.selected)
                                toggle(false)
                              } else await switchTo(p)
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
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
  const strip = (
    <div className="ar-history">
      <strong>{project.name || 'Untitled mix'}</strong>
      <span role="status">
        {!ready ? 'Opening…' : failure ? 'Storage unavailable' : dirty ? 'Saving…' : 'Saved locally'}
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
    warning: failure && (
      <p className="sp-alert" role="alert">
        Local storage failed. Download your project before leaving.{' '}
        <button className={button} onClick={() => exportProject(project)}>
          Download project
        </button>
      </p>
    ),
  }
}
