// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'

vi.mock('./Fades', () => ({ Fades: () => null, FadeShape: () => null }))
vi.mock('../audio/arrange', () => ({
  getLimits: () => ({ frames: 5_760_000, bytes: 134_217_728, sources: 16, tracks: 16, clips: 32, unity: 1, pan: 500 }),
}))

import { ArrangementLane } from './ArrangementLane'

const source = {
  id: 'source-0',
  name: 'Drums.wav',
  frames: 1000,
  channels: 2,
  pcm: new Int16Array(4000),
  listing: { artistName: 'Mira', grant: { allowedFlags: 4 } },
}
const session = {
  sources: [source],
  tracks: [{ label: 'Drums', gain: 1, pan: 0, mute: false }],
  clips: [{ source: 0, track: 0, from: 0, to: 1000, start: 0 }],
}

let callbacks: {
  copy: ReturnType<typeof vi.fn>
  paste: ReturnType<typeof vi.fn>
  toggleSolo: ReturnType<typeof vi.fn>
  change: ReturnType<typeof vi.fn>
  edit: ReturnType<typeof vi.fn>
  repeat: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  select: ReturnType<typeof vi.fn>
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})
  vi.spyOn(Element.prototype, 'hasPointerCapture').mockImplementation(() => true)
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1000 })
  callbacks = {
    copy: vi.fn(),
    paste: vi.fn(),
    toggleSolo: vi.fn(),
    change: vi.fn(),
    edit: vi.fn(),
    repeat: vi.fn(),
    remove: vi.fn(),
    select: vi.fn(),
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const props = (overrides: Record<string, unknown> = {}) => ({
  session: session as never,
  track: 0,
  length: 300,
  solo: false,
  markers: [{ frame: 149 }, { frame: 151 }],
  snap: 480,
  repair: vi.fn(() => <span>Repair</span>),
  selected: 0,
  busy: false,
  ...callbacks,
  ...overrides,
})

describe('ArrangementLane', () => {
  it('edits channel controls, clips, names and drag markers', () => {
    const { container } = render(<ArrangementLane {...(props() as unknown as ComponentProps<typeof ArrangementLane>)} />)
    fireEvent.click(screen.getByLabelText('Mute'))
    expect(callbacks.change).toHaveBeenCalledWith({ mute: true })

    const ranges = container.querySelectorAll('input[type="range"]')
    fireEvent.change(ranges[0]!, { target: { value: '0.5' } })
    expect(callbacks.change).toHaveBeenCalledWith({ gain: 0.5 })
    fireEvent.change(ranges[1]!, { target: { value: '200' } })
    expect(callbacks.change).toHaveBeenCalledWith({ pan: 200 })

    fireEvent.click(screen.getByText('Fold'))
    expect(screen.getByText('Expand')).toBeTruthy()

    const clip = container.querySelector('.ar-clip')!
    fireEvent.keyDown(clip, { key: 'ArrowRight' })
    expect(callbacks.edit).toHaveBeenCalledWith(0, expect.objectContaining({ start: 480 }))
    fireEvent.keyDown(clip, { key: 'x' })

    fireEvent.change(screen.getByLabelText('Channel name'), { target: { value: 'Kit' } })
    expect(callbacks.change).toHaveBeenCalledWith({ label: 'Kit' })
    fireEvent.change(screen.getByLabelText('Clip name'), { target: { value: 'Intro' } })
    expect(callbacks.edit).toHaveBeenCalledWith(0, { label: 'Intro' })

    // Pointer drag exercises marker matching and sorting.
    fireEvent.pointerDown(clip, { button: 0, isPrimary: true, clientX: 100, pointerId: 1 })
    fireEvent.pointerMove(clip, { clientX: 600, pointerId: 1 })
    fireEvent.pointerUp(clip, { pointerId: 1 })

    fireEvent.click(screen.getByText('Repeat'))
    fireEvent.click(screen.getByText('Layer'))
    fireEvent.click(screen.getByText('Remove'))
    fireEvent.click(screen.getByText('Copy clip'))
    fireEvent.click(screen.getByText('Paste after clip'))
    expect(callbacks.repeat).toHaveBeenCalledTimes(2)
    expect(callbacks.remove).toHaveBeenCalledWith(0)
    expect(callbacks.copy).toHaveBeenCalled()
    expect(callbacks.paste).toHaveBeenCalled()
  })

  it('handles time input edits and keyboard gain changes', () => {
    vi.stubGlobal('AudioContext', class {})
    const { container } = render(<ArrangementLane {...(props({ solo: true }) as unknown as ComponentProps<typeof ArrangementLane>)} />)
    const numbers = container.querySelectorAll('input[type="number"]')
    fireEvent.change(numbers[0]!, { target: { value: '1' } })
    fireEvent.blur(numbers[0]!)
    expect(callbacks.edit).toHaveBeenCalledWith(0, { start: 48000 })
    fireEvent.change(numbers[0]!, { target: { value: '' } })
    const gain = container.querySelectorAll('input[type="range"]')[0]!
    fireEvent.keyDown(gain, { key: 'ArrowUp' })
    expect(callbacks.change).toHaveBeenCalledWith(expect.objectContaining({ gain: expect.any(Number) }))
    fireEvent.click(screen.getByText('Solo'))
    expect(callbacks.toggleSolo).toHaveBeenCalled()
  })
})
