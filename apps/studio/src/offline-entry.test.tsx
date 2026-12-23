// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  node: null as null | React.ReactNode,
  loadWasmModule: vi.fn(),
  initSync: vi.fn(),
  applyStoredTheme: vi.fn(),
  renderCalls: 0,
}))

vi.mock('react-dom/client', () => ({
  createRoot: () => ({
    render: (node: React.ReactNode) => {
      mocks.renderCalls++
      mocks.node = node
    },
  }),
}))
vi.mock('@stemproof/ui', () => ({
  applyStoredTheme: mocks.applyStoredTheme,
  IconLayers: () => <span data-testid="layers-icon" />,
  AppShell: ({
    headerLeft,
    headerRight,
    groups,
    children,
  }: {
    headerLeft?: React.ReactNode
    headerRight?: React.ReactNode
    groups?: Array<{ title: string; items: Array<{ id: string; label: string; active?: boolean; onClick?: () => void }> }>
    children?: React.ReactNode
  }) => (
    <div>
      {headerLeft}
      {headerRight}
      {groups?.map((group) =>
        group.items.map((item) => (
          <button key={item.id} data-testid={'nav-' + item.id} onClick={item.onClick}>
            {item.label}
          </button>
        )),
      )}
      {children}
    </div>
  ),
}))
vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: mocks.loadWasmModule }))
vi.mock('@stemproof/generated/stemproof.js', () => ({ initSync: mocks.initSync }))
vi.mock('./recut/RecutPanel', () => ({
  RecutPanel: ({ active }: { active: boolean }) => <div data-testid="recut" data-active={String(active)} />,
}))
vi.mock('./Arrangement', () => ({
  default: ({ active, onBack }: { active: boolean; onBack?: () => void }) => (
    <div data-testid="arrangement" data-active={String(active)}>
      <button type="button" onClick={onBack}>
        Back to recut
      </button>
    </div>
  ),
}))
vi.mock('./style.css', () => ({}))

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  mocks.node = null
  mocks.renderCalls = 0
  mocks.loadWasmModule.mockResolvedValue({ module: true })
  document.body.innerHTML = '<div id="root"></div>'
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('offline studio entry', () => {
  it('starts after loading wasm, renders the shell, switches modes and handles back', async () => {
    await import('./offline-entry')
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.applyStoredTheme).toHaveBeenCalled()
    expect(mocks.loadWasmModule).toHaveBeenCalled()
    expect(mocks.initSync).toHaveBeenCalledWith({ module: { module: true } })
    expect(mocks.renderCalls).toBe(1)
    expect(mocks.node).toBeTruthy()

    render(mocks.node)
    expect(screen.getByText('Offline studio').textContent).toBe('Offline studio')
    expect(screen.getByText('Local files only').textContent).toBe('Local files only')
    expect(screen.getByTestId('recut').getAttribute('data-active')).toBe('true')
    const studioButtons = screen.getAllByRole('button', { name: 'Studio' })
    expect(studioButtons).toHaveLength(1)
    fireEvent.click(studioButtons[0]!)
    expect(screen.getByTestId('arrangement').getAttribute('data-active')).toBe('true')
    expect(screen.getByTestId('recut').getAttribute('data-active')).toBe('false')

    // Back button from Arrangement returns to the recut view.
    fireEvent.click(screen.getByRole('button', { name: 'Back to recut' }))
    expect(screen.getByTestId('recut').getAttribute('data-active')).toBe('true')

    // Sidebar group toggles both modes.
    fireEvent.click(screen.getByTestId('nav-arrange'))
    expect(screen.getByTestId('arrangement').getAttribute('data-active')).toBe('true')
    fireEvent.click(screen.getByTestId('nav-recut'))
    expect(screen.getByTestId('recut').getAttribute('data-active')).toBe('true')
    fireEvent.click(screen.getByTestId('nav-arrange'))
    expect(screen.getAllByRole('button', { name: 'Studio' })).toHaveLength(1)
  })

  it('shows a fallback when the local wasm module fails to load', async () => {
    mocks.loadWasmModule.mockRejectedValueOnce(new Error('missing'))
    await import('./offline-entry')
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.initSync).not.toHaveBeenCalled()
    expect(mocks.renderCalls).toBe(0)
    expect(document.getElementById('root')?.textContent).toBe(
      'Cannot start the local verifier. Open a complete copy of the offline studio.',
    )
  })
})
