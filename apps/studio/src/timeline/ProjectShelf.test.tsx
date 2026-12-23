// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fresh: vi.fn(),
  read: vi.fn(),
  list: vi.fn(),
  projectWriter: vi.fn(),
  writer: Object.assign(vi.fn(), { remove: vi.fn() }),
  importProject: vi.fn(),
  exportProject: vi.fn(),
  removeMix: vi.fn(),
  registerDraft: vi.fn(() => vi.fn()),
  newBriefIds: vi.fn(() => ({ campaignId: 'camp', recipientId: 'rec' })),
  versionChanges: vi.fn(() => 'changed'),
  versionStatus: vi.fn(() => 'status'),
  mixerKey: vi.fn(() => undefined as string | undefined),
  invalidate: vi.fn(),
}))

const session = (clipCount = 1) => ({
  sources: [{ id: 'take-1', name: 'Vocal take', frames: 48000, pcm: new Uint8Array(new Int16Array(16).buffer), channels: 1 }],
  tracks: [{ label: 'Vocal', gain: 100, pan: 0, mute: false }],
  clips: Array.from({ length: clipCount }, (_, i) => ({ source: 0, track: 0, from: 0, to: 48000, start: i * 48000, fadeIn: i ? 100 : 0, fadeOut: i ? 200 : 0 })),
})

const projectFixture = () => ({
  id: 'project-1',
  name: 'Song sketch',
  selected: 0,
  licensing: { client: 'Client', campaign: 'Camp', ids: { campaignId: 'camp', recipientId: 'rec' } },
  session: session(),
})

const storedRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'project-1',
  name: 'Song sketch',
  licensing: { client: 'Client', campaign: 'Camp' },
  selected: 0,
  revision: 2,
  updated: 1700000000000,
  parent: '',
  session: session(),
  ...overrides,
})

vi.mock('@stemproof/ui', async () => {
  const React = await import('react')
  const Dialog = {
    Root: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Overlay: () => null,
    Content: ({ children, onCloseAutoFocus }: { children: React.ReactNode; onCloseAutoFocus?: (e: { preventDefault(): void }) => void }) => (
      <div>{children}<button onClick={() => onCloseAutoFocus?.({ preventDefault() {} })}>Blur dialog</button></div>
    ),
    Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => <button {...(props as object)}>{children}</button>,
  }
  const usePagination = <T,>(items: T[], options: { defaultPageSize?: number } = {}) => {
    const [page, setPage] = React.useState(1)
    const pageSize = options.defaultPageSize ?? 6
    const start = (page - 1) * pageSize
    return { page, setPage, pageSize, totalItems: items.length, startIndex: start, items: items.slice(start, start + pageSize) }
  }
  const ActionDialog = ({
    label,
    ariaLabel,
    title,
    description,
    open,
    onOpenChange,
    disabled,
    children,
  }: {
    label: string
    ariaLabel?: string
    title?: string
    description: string
    open?: boolean
    onOpenChange?: (open: boolean) => void
    disabled?: boolean
    children: React.ReactNode
  }) => (
    <>
      <button type="button" disabled={disabled} aria-label={ariaLabel} onClick={() => onOpenChange?.(true)}>
        {label}
      </button>
      {open && (
        <div role="dialog" aria-label={title ?? label}>
          <h3>{title ?? label}</h3>
          <p>{description}</p>
          {children}
        </div>
      )}
    </>
  )
  return {
    ActionDialog,
    Dialog,
    IconFolder: () => <span />,
    IconX: () => <span />,
    IconDownload: () => <span />,
    IconUpload: () => <span />,
    Pagination: ({ label }: { label: string }) => <div data-testid="pagination">{label}</div>,
    SleevePrint: ({ id }: { id: string }) => <span data-testid="sleeve">{id}</span>,
    mix: () => null,
    mixerKey: mocks.mixerKey,
    usePagination,
  }
})
vi.mock('./Overview', () => ({ Overview: () => <div data-testid="overview" /> }))
vi.mock('./RecordingStorage', () => ({ RecordingStorage: ({ rows }: { rows: unknown[] }) => <div data-testid="storage">{rows.length}</div> }))
vi.mock('./versionStatus', () => ({
  versionChanges: mocks.versionChanges,
  versionStatus: mocks.versionStatus,
}))
vi.mock('../workspace/flush', () => ({ registerDraft: mocks.registerDraft }))
vi.mock('../catalog/brief', () => ({ newBriefIds: mocks.newBriefIds }))
vi.mock('../audio/arrange', () => ({
  getLimits: () => ({ frames: 48000 * 120, unity: 100, pan: 100 }),
  duration: (s: { clips: { start: number; to: number; from: number }[] }) =>
    Math.max(0, ...s.clips.map((c) => c.start + c.to - c.from)),
}))
vi.mock('./projects', () => {
  class ProjectConflict extends Error {
    newer: unknown
    constructor(newer: unknown) {
      super('conflict')
      this.newer = newer
    }
  }
  return {
    fresh: mocks.fresh,
    read: mocks.read,
    list: mocks.list,
    projectWriter: mocks.projectWriter,
    ProjectConflict,
    importProject: mocks.importProject,
    exportProject: mocks.exportProject,
    removeMix: mocks.removeMix,
  }
})

import { ProjectConflict } from './projects'
import { useProject, type VersionInfo } from './ProjectShelf'

function Harness({ active = true, busy = false, info }: { active?: boolean; busy?: boolean; info?: VersionInfo }) {
  const p = useProject(active, busy, mocks.invalidate, info)
  const meta = {
    id: p.id,
    name: p.name,
    ready: p.ready,
    open: p.open,
    working: p.working,
    canPropose: p.canPropose,
    selected: p.selected,
    clips: p.session.clips.length,
    source: p.session.sources[0]?.id ?? '',
    licensing: p.licensing,
  }
  return (
    <div>
      <span data-testid="meta">{JSON.stringify(meta)}</span>
      <button onClick={() => p.update({ ...session(2), sources: [...p.session.sources] })}>Update</button>
      <button onClick={() => p.update({ ...session(3), sources: [{ ...p.session.sources[0]!, id: 'take-2', name: 'Second' }] }, 1, p.licensing, true)}>Separate</button>
      <button onClick={() => p.setLicensing({ client: 'New client', campaign: 'New camp' })}>Set licensing</button>
      <button onClick={() => p.setLicensing({ client: 'New client', campaign: 'New camp' })}>Repeat licensing</button>
      <button onClick={() => p.setLicensing({ client: 'Brief client', campaign: '', brief: { label: 'Brief', campaignId: 'c', recipientId: 'r', useAt: '100' } as never })}>Brief licensing</button>
      <button onClick={() => p.select(2)}>Select 2</button>
      <button onClick={() => void p.commitProposal({ ...session(4), sources: [...p.session.sources] }, new AbortController().signal).catch((error) => { (window as unknown as { commitError?: string }).commitError = (error as Error).message })}>Commit</button>
      <button onClick={() => void p.newProject(session(), 'Fresh mix', '123')}>New project</button>
      {p.strip}
      {p.controls}
      {p.warning}
    </div>
  )
}

function meta() {
  return JSON.parse(screen.getByTestId('meta').textContent!) as {
    id: string
    name: string
    ready: boolean
    open: boolean
    working: boolean
    canPropose: boolean
    selected: number
    clips: number
    source: string
    licensing: { client: string; campaign: string; ids?: { campaignId: string; recipientId: string }; brief?: unknown }
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.fresh.mockImplementation(() => ({
    id: 'fresh-' + Math.random().toString(36).slice(2),
    name: 'Untitled mix',
    licensing: { client: '', campaign: '' },
    selected: 0,
    session: { sources: [], tracks: [], clips: [] },
  }))
  mocks.read.mockResolvedValue({ project: projectFixture(), revision: 2 })
  mocks.list.mockResolvedValue([])
  mocks.writer.mockResolvedValue(undefined)
  mocks.writer.remove.mockResolvedValue(undefined)
  mocks.projectWriter.mockReturnValue(mocks.writer)
  mocks.importProject.mockResolvedValue({ ...projectFixture(), id: 'imported', name: 'Imported' })
  mocks.newBriefIds.mockReturnValue({ campaignId: 'camp-a', recipientId: 'rec-a' })
  Object.defineProperty(window, 'confirm', { value: vi.fn(() => true), configurable: true })
})

afterEach(() => {
  cleanup()
})

describe('useProject', () => {
  it('loads a project, autosaves changes, supports undo/redo, licensing and proposals', async () => {
    const draft = vi.fn()
    mocks.registerDraft.mockReturnValue(draft)
    render(<Harness />)
    await waitFor(() => expect(meta().ready).toBe(true))
    expect(meta().id).toBe('project-1')
    expect(screen.getByRole('status').textContent).toBe('Saved locally')
    expect(mocks.versionChanges).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Update'))
    expect(meta().clips).toBe(2)
    expect(screen.getByRole('status').textContent).toBe('Saving…')
    expect(mocks.invalidate).toHaveBeenCalled()
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    await waitFor(() => expect(mocks.writer).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved locally'))
    expect(mocks.registerDraft).toHaveBeenCalled()

    // Undo and redo travel the history stack; keyboard undo uses mixerKey.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(meta().clips).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(meta().clips).toBe(2)
    mocks.mixerKey.mockReturnValueOnce('Undo')
    fireEvent.keyDown(window, { key: 'z' })
    expect(meta().clips).toBe(1)
    mocks.mixerKey.mockReturnValueOnce('Redo')
    fireEvent.keyDown(window, { key: 'z' })
    expect(meta().clips).toBe(2)

    // Separate edits with licensing keep history entries and license metadata.
    fireEvent.click(screen.getByText('Separate'))
    expect(meta().clips).toBe(3)
    expect(meta().source).toBe('take-2')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(meta().clips).toBe(2)

    // Licensing preserves a stable scope until client/campaign changes.
    fireEvent.click(screen.getByText('Set licensing'))
    expect(meta().licensing.ids).toEqual({ campaignId: 'camp-a', recipientId: 'rec-a' })
    fireEvent.click(screen.getByText('Repeat licensing'))
    expect(meta().licensing.ids).toEqual({ campaignId: 'camp-a', recipientId: 'rec-a' })
    fireEvent.click(screen.getByText('Brief licensing'))
    expect(meta().licensing.brief).toBeTruthy()
    fireEvent.click(screen.getByText('Select 2'))
    expect(meta().selected).toBe(2)

    // Commit proposal persists the session and updates history.
    const beforeCommit = mocks.writer.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByText('Commit'))
    })
    await waitFor(() => expect(mocks.writer.mock.calls.length).toBe(beforeCommit + 1))
    expect(meta().clips).toBe(4)
    expect((window as unknown as { commitError?: string }).commitError).toBeUndefined()

    // New project switches through a fresh writer and adopts the new mix.
    await act(async () => {
      fireEvent.click(screen.getByText('New project'))
    })
    await waitFor(() => expect(meta().name).toBe('Fresh mix'))
    expect(meta().clips).toBe(1)
    expect(meta().ready).toBe(true)
  })

  it('browses versions and projects, compares versions, saves, duplicates, deletes and imports', async () => {
    const rows = [
      storedRow({ id: 'project-1' }),
      storedRow({ id: 'version-1', name: 'Version one', parent: 'project-1', revision: 3, updated: 1700000001000 }),
      storedRow({ id: 'version-2', name: 'Version two', parent: 'project-1', revision: 4, updated: 1700000002000 }),
      storedRow({ id: 'other-1', name: 'Other mix', parent: '', revision: 5, session: session(0) }),
    ]
    mocks.list.mockResolvedValue(rows)
    mocks.read.mockImplementation(async (id?: string) => {
      if (id === 'version-1') return { project: { ...projectFixture(), id: 'project-1', name: 'Restored version', session: session(2) }, revision: 3 }
      if (id === 'other-1') return { project: { ...projectFixture(), id: 'other-1', name: 'Other mix' }, revision: 5 }
      return { project: projectFixture(), revision: 2 }
    })
    const refresh = vi.fn(async () => {})
    render(<Harness info={{ status: mocks.versionStatus, refresh }} />)
    await waitFor(() => expect(meta().ready).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    await screen.findByText('Version one')
    expect(screen.getByText('Other projects')).toBeTruthy()
    expect(screen.getByTestId('storage').textContent).toBe('4')
    expect(screen.getAllByTestId('pagination').length).toBeGreaterThan(0)
    expect(screen.getAllByText('status').length).toBeGreaterThan(0)

    // Refresh decisions with wallet updates status.
    await act(async () => {
      fireEvent.click(screen.getByText('Refresh decisions with wallet'))
    })
    await screen.findByText('Review decisions and local orders refreshed.')
    expect(refresh).toHaveBeenCalled()

    // Compare a version against another saved version.
    fireEvent.click(screen.getAllByRole('button', { name: 'Compare' })[0]!)
    expect(screen.getByText('Compare against')).toBeTruthy()
    const select = screen.getByRole('combobox')
    fireEvent.change(select, { target: { value: 'version-2' } })
    expect((select as HTMLSelectElement).value).toBe('version-2')
    fireEvent.change(select, { target: { value: '' } })
    expect((select as HTMLSelectElement).value).toBe('')
    fireEvent.click(screen.getAllByRole('button', { name: 'Compare' })[0]!)

    // Restore a saved version into the draft.
    await act(async () => {
      fireEvent.click(screen.getByText('Version one').closest('button')!)
    })
    await waitFor(() => expect(meta().clips).toBe(2))
    expect(meta().open).toBe(false)

    // Reopen, save a named version and duplicate.
    fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    await screen.findByText('Version one')
    const versionName = screen.getByPlaceholderText('Song sketch')
    fireEvent.change(versionName, { target: { value: '  Named version  ' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save version' }))
    })
    await waitFor(() => expect(mocks.writer).toHaveBeenCalledWith(expect.objectContaining({ name: 'Song sketch' }), 'Named version', undefined))

    // Delete versions (cancel then confirm).
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete version' })[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.removeMix).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete version' })[0]!)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    })
    await waitFor(() => expect(mocks.removeMix).toHaveBeenCalled())

    // Delete the root project.
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(mocks.writer.remove).toHaveBeenCalledWith('project-1'))
    expect(meta().name).toBe('Untitled mix')

    // Download project, import valid and invalid project files.
    fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /Download project/ })[0]!)
    expect(mocks.exportProject).toHaveBeenCalled()
    const fileInput = screen.getByLabelText(/Open project file/)
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [new File(['x'], 'mix.spmix')] } })
    })
    await waitFor(() => expect(mocks.importProject).toHaveBeenCalled())
    await waitFor(() => expect(meta().name).toBe('Imported'))
    fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    mocks.importProject.mockRejectedValueOnce(new Error('bad file'))
    await act(async () => {
      fireEvent.change(screen.getByLabelText(/Open project file/), { target: { files: [new File(['x'], 'bad.spmix')] } })
    })
    await screen.findByText('Cannot read this project. Choose a complete .spmix backup.')

    // Duplicate and start a new mix.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
    })
    await waitFor(() => expect(meta().name).toBe('Imported copy'))
    fireEvent.click(screen.getByRole('button', { name: 'New mix' }))
    await waitFor(() => expect(meta().ready).toBe(true))
  })

  it('handles conflicts, storage failures, load errors and inactive state', async () => {
    const newer = storedRow({
      id: 'project-1',
      revision: 3,
      name: 'Newer tab',
      session: { ...session(3), tracks: [{ label: 'Other', gain: 50, pan: 10, mute: true }] },
    })
    mocks.writer.mockRejectedValueOnce(new ProjectConflict(newer))
    render(<Harness />)
    await waitFor(() => expect(meta().ready).toBe(true))
    fireEvent.click(screen.getByText('Update'))
    await waitFor(() => expect(meta().open).toBe(true))
    expect(screen.getByText('Autosave paused')).toBeTruthy()
    expect(screen.getByText('Another tab saved this mix')).toBeTruthy()
    expect(screen.getByText('Track settings differ.')).toBeTruthy()
    expect(screen.getByText('Clip placements or edits differ.')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Download project/ }).length).toBeGreaterThan(0)
    // Blur dialog autofocus handler.
    fireEvent.click(screen.getByText('Blur dialog'))

    // Resolve by loading newer changes.
    mocks.read.mockImplementationOnce(async (id?: string) => {
      if (id === 'project-1') return { project: { ...projectFixture(), name: 'Newer loaded' }, revision: 3 }
      return { project: projectFixture(), revision: 2 }
    })
    await act(async () => {
      fireEvent.click(screen.getByText('Load newer changes'))
    })
    await waitFor(() => expect(meta().name).toBe('Newer loaded'))
    expect(meta().open).toBe(false)

    // Keep changes as a copy.
    mocks.writer.mockRejectedValueOnce(new ProjectConflict(newer))
    fireEvent.click(screen.getByText('Update'))
    await waitFor(() => expect(meta().open).toBe(true))
    await act(async () => {
      fireEvent.click(screen.getByText('Keep my changes as a copy'))
    })
    await waitFor(() => expect(meta().name).toBe('Newer loaded copy'))

    // Deleted conflict shows discard option.
    mocks.writer.mockRejectedValueOnce(new ProjectConflict(null))
    fireEvent.click(screen.getByText('Update'))
    await waitFor(() => expect(screen.getByText('Another tab deleted this mix')).toBeTruthy())
    await act(async () => {
      fireEvent.click(screen.getByText('Discard deleted draft'))
    })
    await waitFor(() => expect(meta().name).toBe('Untitled mix'))

    // Storage failure shows warning and download action.
    mocks.writer.mockRejectedValueOnce(new Error('quota'))
    fireEvent.click(screen.getByText('Update'))
    await waitFor(() => expect(screen.getByText('Storage unavailable')).toBeTruthy())
    expect(screen.getByText(/Local storage failed/)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: /Download project/ })[0]!)
    expect(mocks.exportProject).toHaveBeenCalled()
    cleanup()

    // Initial read failure surfaces storage unavailable from start.
    mocks.read.mockRejectedValueOnce(new Error('read failed'))
    render(<Harness />)
    await waitFor(() => expect(meta().ready).toBe(true))
    expect(meta().open).toBe(false)
    expect(screen.getByText('Storage unavailable')).toBeTruthy()
    cleanup()

    // List failures show errors; non-Error falls back to generic text.
    mocks.list.mockRejectedValueOnce(new Error('list failed'))
    render(<Harness />)
    await waitFor(() => expect(meta().ready).toBe(true))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    })
    await screen.findByText('list failed')
    fireEvent.click(screen.getByText('Blur dialog'))
    cleanup()

    // Open dialog then commit proposal rejects when a dialog is open.
    mocks.list.mockResolvedValueOnce([])
    render(<Harness />)
    await waitFor(() => expect(meta().ready).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    await waitFor(() => expect(meta().open).toBe(true))
    expect(meta().canPropose).toBe(false)
    await act(async () => {
      fireEvent.click(screen.getByText('Commit'))
    })
    expect((window as unknown as { commitError?: string }).commitError).toBe('Resolve the project save before applying edits.')
    cleanup()

    // Non-Error list rejection falls back to a generic message.
    mocks.list.mockRejectedValueOnce('offline')
    render(<Harness />)
    await waitFor(() => expect(meta().ready).toBe(true))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Mix projects/ }))
    })
    await screen.findByText('Could not open local projects.')
    cleanup()

    // Inactive project does not load and busy blocks keyboard shortcuts.
    mocks.read.mockClear()
    render(<Harness active={false} />)
    await act(async () => {})
    expect(meta().ready).toBe(false)
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.projectWriter).toHaveBeenCalled()
  })
})
