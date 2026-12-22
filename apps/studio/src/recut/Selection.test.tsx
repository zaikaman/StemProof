// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'

const mocks = vi.hoisted(() => ({
  callbacks: [] as Array<() => void>,
  player: {
    close: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    replace: vi.fn(),
    play: vi.fn(async () => {}),
    volume: vi.fn(),
  },
  onFrame: null as unknown,
  onError: null as unknown,
}))

vi.mock('@stemproof/ui', () => ({
  IconSliders: () => <span />,
  Instrument: ({ index }: { index: number }) => <span data-testid={'instrument-' + index} />,
}))
vi.mock('../audio/transport', () => ({
  transport: (onFrame: unknown, onError: unknown) => {
    mocks.onFrame = onFrame
    mocks.onError = onError
    return mocks.player
  },
}))
vi.mock('../export/wire', () => ({ parts: ['Drums', 'Bass', 'Keys'] }))
vi.mock('./cut', () => ({ SIX_SECONDS: 288000 }))

import { Selection } from './Selection'

const originalPcm = new Uint8Array(new Int16Array([1000, -2000, 3000, -4000, 32767, -32768, 0, 500]).buffer)
const oddPcm = new Uint8Array(new Int16Array([200, -300, 400, -500]).buffer).slice(1)

function recipe(tracks: Array<Record<string, unknown>> = []) {
  return {
    masterFrames: 480000,
    tracks: tracks.length
      ? tracks
      : [
          { inFrame: 0, outFrame: 48000, startFrame: 0, gainQ16: 65536, mute: false },
          { inFrame: 0, outFrame: 48000, startFrame: 100, gainQ16: 32768, mute: true },
        ],
  }
}

function original(overrides: Record<string, unknown> = {}) {
  return {
    action: 'opened' as const,
    pcm: originalPcm,
    recipe: recipe(),
    ...overrides,
  }
}

function dispatchPointer(node: Element, type: string, init: Record<string, unknown>) {
  if (type === 'pointerdown') fireEvent.pointerDown(node, init)
  else if (type === 'pointermove') fireEvent.pointerMove(node, init)
  else fireEvent(node, new Event(type))
}

function renderSelection(overrides: Record<string, unknown> = {}) {
  const props = {
    original: original(),
    preview: undefined,
    start: 0,
    change: vi.fn(),
    disabled: false,
    active: true,
    ...overrides,
  }
  const view = render(<Selection {...(props as unknown as ComponentProps<typeof Selection>)} />)
  return { view, props }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.callbacks.length = 0
  mocks.player.play.mockResolvedValue(undefined)
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { value: 480, configurable: true })
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { value: 96, configurable: true })
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: vi.fn(() => ({
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      fillStyle: '',
    })),
    configurable: true,
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: () => void
      constructor(callback: () => void) {
        this.callback = callback
      }
      observe() {
        mocks.callbacks.push(this.callback)
      }
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: vi.fn(), configurable: true })
  Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { value: vi.fn(() => true), configurable: true })
  Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Selection', () => {
  it('draws both waveform formats, plays original/recut audio and reports errors', () => {
    const preview = {
      pcm: oddPcm,
      clipped: 2,
      digest: 'digest',
      signals: ['ok', 'clipped'],
      recipe: recipe([
        { inFrame: 100, outFrame: 48000, startFrame: 200, gainQ16: 65536, mute: false },
        { inFrame: 0, outFrame: 48000, startFrame: 100, gainQ16: 32768, mute: true },
      ]),
    }
    const { view } = renderSelection({ preview, start: 24000 })
    expect(screen.getByText('Six-second selection')).toBeTruthy()
    expect(screen.getByText('0:00.500 – 0:06.500')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('The preview clips.')

    // Trigger canvas redraw for the little-endian aligned waveform.
    expect(mocks.callbacks.length).toBeGreaterThan(0)
    act(() => {
      mocks.callbacks.forEach((callback) => callback())
    })

    // Play original, then pause, then play recut.
    fireEvent.click(screen.getByRole('button', { name: 'Play original' }))
    expect(mocks.player.replace).toHaveBeenCalledWith(originalPcm)
    expect(mocks.player.play).toHaveBeenCalled()
    act(() => {
      ;(mocks.onFrame as (frame: number, playing: boolean) => void)(1000, true)
    })
    expect(screen.getByRole('button', { name: 'Pause original' })).toBeTruthy()
    expect(screen.getByText(/0:00.021/)).toBeTruthy()
    act(() => {
      ;(mocks.onFrame as (frame: number, playing: boolean) => void)(0, false)
    })
    expect(screen.getByRole('button', { name: 'Play original' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Play recut' }))
    expect(mocks.player.replace).toHaveBeenLastCalledWith(oddPcm)
    expect(mocks.player.seek).toHaveBeenLastCalledWith(0)
    act(() => {
      ;(mocks.onFrame as (frame: number, playing: boolean) => void)(0, true)
    })
    expect(screen.getByRole('button', { name: 'Pause recut' })).toBeTruthy()
    expect(screen.getByText(/0:00.000/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pause recut' }))
    expect(mocks.player.pause).toHaveBeenCalled()
    act(() => {
      ;(mocks.onFrame as (frame: number, playing: boolean) => void)(0, false)
    })

    // Playing again pauses, and switching back to original seeks.
    fireEvent.click(screen.getByRole('button', { name: 'Play recut' }))
    expect(mocks.player.seek).toHaveBeenCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: 'Play original' }))
    expect(mocks.player.seek).toHaveBeenCalledWith(0)

    // Volume control updates the player.
    fireEvent.change(screen.getByLabelText(/Preview volume/), { target: { value: '40' } })
    expect(mocks.player.volume).toHaveBeenCalledWith(0.4)
    expect(screen.getByText('40%')).toBeTruthy()

    // Playback error callback shows the alert.
    act(() => {
      ;(mocks.onError as () => void)()
    })
    expect(screen.getAllByRole('alert').some((node) => node.textContent?.includes('Playback stopped.'))).toBe(true)

    // Odd byte offset triggers the DataView draw path.
    view.rerender(
      <Selection
        original={original({ pcm: oddPcm }) as never}
        preview={preview as never}
        start={24000}
        change={vi.fn()}
        disabled={false}
        active
      />,
    )
    act(() => {
      mocks.callbacks.forEach((callback) => callback())
    })

    // Unmount closes the player and active changes pause & seek.
    view.unmount()
    expect(mocks.player.close).toHaveBeenCalled()
  })

  it('moves the selection with the waveform drag, slider and numeric inputs', () => {
    const change = vi.fn()
    const { props, view: first } = renderSelection({ change })
    const root = document.querySelector('.rc-waveform') as HTMLElement
    Object.defineProperty(root, 'getBoundingClientRect', {
      value: () => ({ left: 0, width: 1000, top: 0, height: 100, right: 1000, bottom: 100, x: 0, y: 0, toJSON() {} }),
      configurable: true,
    })
    // Click outside the selection centers the window under the pointer.
    dispatchPointer(root, 'pointerdown', { pointerId: 1, button: 0, isPrimary: true, clientX: 800 })
    expect(change).toHaveBeenCalledWith(192000)
    // Dragging inside the selection preserves the grab offset.
    dispatchPointer(root, 'pointerdown', { pointerId: 2, button: 0, isPrimary: true, clientX: 100 })
    dispatchPointer(root, 'pointermove', { pointerId: 2, clientX: 200 })
    expect(change).toHaveBeenCalledTimes(2)
    dispatchPointer(root, 'lostpointercapture', {})

    // Secondary mouse button and disabled states are ignored.
    change.mockClear()
    dispatchPointer(root, 'pointerdown', { pointerId: 3, button: 2, isPrimary: true, clientX: 500 })
    expect(change).not.toHaveBeenCalled()

    // Range slider and start seconds field.
    fireEvent.change(screen.getByLabelText('Move selection'), { target: { value: '24000' } })
    expect(change).toHaveBeenCalledWith(24000)
    const startInput = screen.getByLabelText('Start (seconds)')
    fireEvent.change(startInput, { target: { value: '1.5' } })
    expect(change).toHaveBeenCalledWith(72000)
    fireEvent.change(startInput, { target: { value: '' } })
    expect(change).toHaveBeenLastCalledWith(NaN)

    // Advanced controls toggle and update frame input with preview comparison table.
    first.unmount()
    const preview = {
      pcm: originalPcm,
      clipped: 0,
      digest: 'digest',
      signals: ['signal-1', 'signal-2'],
      recipe: recipe([
        { inFrame: 100, outFrame: 48000, startFrame: 50, gainQ16: 65536, mute: false },
        { inFrame: 0, outFrame: 48000, startFrame: 120, gainQ16: 32768, mute: false },
      ]),
    }
    const { view } = renderSelection({
      change,
      preview,
      start: 48000,
      active: true,
    })
    const advanced = screen.getByRole('button', { name: /Advanced timing and levels/ })
    fireEvent.click(advanced)
    expect(advanced.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Precision frame & gain readout')).toBeTruthy()
    expect(screen.getByText(/Trimmed/)).toBeTruthy()
    expect(screen.getByText(/Excluded/)).toBeTruthy()
    expect(screen.getByText(/0 to 50/)).toBeTruthy()
    expect(screen.getAllByText(/Drums|Bass|Keys/).length).toBeGreaterThan(0)
    const frameInput = screen.getByLabelText('Start frame')
    fireEvent.change(frameInput, { target: { value: '96000' } })
    expect(change).toHaveBeenCalledWith(96000)
    fireEvent.change(frameInput, { target: { value: '' } })
    expect(change).toHaveBeenLastCalledWith(NaN)

    // Disabled mode blocks interactions.
    change.mockClear()
    view.rerender(
      <Selection
        original={props.original as never}
        preview={preview as never}
        start={48000}
        change={change}
        disabled
        active={false}
      />,
    )
    const disabledRoot = document.querySelector('.rc-waveform') as HTMLElement
    dispatchPointer(disabledRoot, 'pointerdown', { pointerId: 4, button: 0, isPrimary: true, clientX: 500 })
    expect(change).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: /Play original/ }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByLabelText('Move selection') as HTMLInputElement).disabled).toBe(true)
  })
})
