// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  music: {
    playing: false,
    error: '',
    solo: -1,
    duration: 15,
    toggle: vi.fn(async () => {}),
    mix: vi.fn(),
    edition: vi.fn(),
    audition: vi.fn(),
    seek: vi.fn(),
    position: vi.fn(() => 0),
    start: vi.fn(),
  },
  jumps: [] as number[],
  mql: {
    matches: false,
    addEventListener: vi.fn((_event: string, listener: () => void) => {
      mocks.mqlListener = listener
    }),
    removeEventListener: vi.fn(),
  },
  mqlListener: null as null | (() => void),
  ioCallback: null as null | ((entries: unknown[]) => void),
  observed: [] as Element[],
  scrollTo: vi.fn(),
  scrollIntoView: vi.fn(),
  now: 1000,
  dialogShown: 0,
}))

vi.mock('@stemproof/ui/preview', () => ({ usePreview: () => mocks.music }))
vi.mock('@stemproof/ui/site', () => ({ Mark: () => <span data-testid="mark" /> }))
vi.mock('@stemproof/ui/record', () => ({ pressRecordUrl: () => 'face.webp' }))
vi.mock('./Opening', () => ({
  Opening: () => <div data-testid="opening" />,
  Landscape: () => <div data-testid="landscape" />,
  NorthstarLabel: () => <span data-testid="northstar-label" />,
  PreviewTimeline: () => <div data-testid="preview-timeline" />,
}))
vi.mock('./Session', () => ({
  Session: ({ music }: { music: typeof mocks.music }) => (
    <div data-testid="session">
      <button type="button" onClick={() => music.audition(0)}>
        Solo drums
      </button>
    </div>
  ),
  Handoff: ({ mode, onChange }: { mode: string; onChange: (mode: string) => void }) => (
    <div data-testid="handoff" data-mode={mode}>
      <button type="button" onClick={() => onChange('review')}>
        Review link
      </button>
      <button type="button" onClick={() => onChange('production')}>
        Production
      </button>
      <button type="button" onClick={() => onChange('listening')}>
        Listening
      </button>
    </div>
  ),
}))
vi.mock('./Objects', () => ({
  Jackets: () => <div />,
  PayoutHub: () => <div />,
  Recorder: () => <div />,
  Releases: () => <div />,
  Report: () => <div />,
  Waveform: () => <div />,
  ReviewSlip: () => <div data-testid="review-slip" />,
  TransportIcon: ({ glyph }: { glyph: string }) => <span data-testid={'transport-' + glyph} />,
}))
vi.mock('./ChapterArt', () => ({ ChapterArt: () => <div /> }))
vi.mock('./motion', () => ({
  useMotion: (_root: unknown, setChapter: (chapter: number) => void) => ({
    jump: (chapter: number) => {
      mocks.jumps.push(chapter)
      setChapter(chapter)
    },
  }),
}))

import { Landing } from './Landing'

beforeEach(() => {
  vi.resetAllMocks()
  mocks.jumps = []
  mocks.observed = []
  mocks.dialogShown = 0
  mocks.mql.matches = false
  mocks.mqlListener = null
  mocks.music = {
    playing: false,
    error: '',
    solo: -1,
    duration: 15,
    toggle: vi.fn(async () => {}),
    mix: vi.fn(),
    edition: vi.fn(),
    audition: vi.fn(),
    seek: vi.fn(),
    position: vi.fn(() => 0),
    start: vi.fn(),
  }
  vi.stubGlobal('matchMedia', vi.fn(() => mocks.mql))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        mocks.ioCallback = callback
      }
      observe(el: Element) {
        mocks.observed.push(el)
      }
      disconnect() {}
    },
  )
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    callback(0)
    return 1
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  mocks.scrollTo = vi.fn()
  vi.stubGlobal('scrollTo', mocks.scrollTo)
  mocks.scrollIntoView = vi.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    value: mocks.scrollIntoView,
    configurable: true,
  })
  vi.spyOn(performance, 'now').mockImplementation(() => mocks.now)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    value: function (this: HTMLDialogElement) {
      this.open = true
      mocks.dialogShown++
    },
    configurable: true,
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    value: function (this: HTMLDialogElement) {
      this.open = false
      this.dispatchEvent(new Event('close'))
    },
    configurable: true,
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Landing', () => {
  it('drives the desktop chapters, vinyl actions, handoff, FAQ dialog and compact switch', () => {
    render(<Landing />)
    expect(screen.getByTestId('landscape')).toBeTruthy()
    expect(screen.getByTestId('opening')).toBeTruthy()

    // Navigation and chapter jump controls.
    fireEvent.click(screen.getByRole('button', { name: 'How it works' }))
    expect(mocks.jumps).toContain(1)
    fireEvent.click(screen.getByRole('button', { name: 'StemProof home' }))
    expect(mocks.jumps).toContain(0)
    fireEvent.click(screen.getByRole('button', { name: 'Intro' }))
    fireEvent.click(screen.getByRole('button', { name: 'Campaigns' }))
    expect(mocks.jumps).toContain(7)

    // Vinyl actions at chapter 0, 1 and 7.
    fireEvent.click(screen.getByRole('button', { name: 'StemProof home' }))
    const vinyls = document.querySelectorAll('.lp')
    fireEvent.click(vinyls[0]!)
    expect(mocks.music.toggle).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Stems' }))
    fireEvent.click(document.querySelectorAll('.lp')[1]!)
    expect(mocks.music.audition).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByRole('button', { name: 'Campaigns' }))
    fireEvent.click(document.querySelectorAll('.lp')[1]!)
    expect(screen.getByText(/Master B matches Campaign B/)).toBeTruthy()
    fireEvent.click(document.querySelectorAll('.lp')[0]!)
    expect(screen.getByText(/Master A matches Campaign A/)).toBeTruthy()

    // Recut controls, handoff options and report toggle.
    fireEvent.click(screen.getByRole('button', { name: 'Recut' }))
    fireEvent.click(screen.getByRole('button', { name: /Play recut/ }))
    expect(mocks.music.edition).toHaveBeenCalledWith(6)
    fireEvent.click(screen.getByRole('button', { name: /Play original/ }))
    expect(mocks.music.edition).toHaveBeenCalledWith(15)
    fireEvent.click(screen.getByRole('button', { name: 'Production' }))
    expect(screen.getByTestId('handoff').getAttribute('data-mode')).toBe('production')
    fireEvent.click(screen.getByRole('button', { name: 'Listening' }))
    expect(screen.getByTestId('handoff').getAttribute('data-mode')).toBe('listening')
    fireEvent.click(screen.getByRole('button', { name: 'Review link' }))
    expect(screen.getByTestId('handoff').getAttribute('data-mode')).toBe('review')
    fireEvent.click(screen.getByRole('button', { name: 'Mismatch' }))
    expect(screen.getByText(/The payment is valid/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }))
    expect(screen.getByText(/passes every check/)).toBeTruthy()

    // Step button cycles to the next chapter; at the finale it goes back to top.
    fireEvent.click(screen.getByRole('button', { name: 'StemProof home' }))
    fireEvent.click(screen.getByRole('button', { name: /Scroll to Stems/ }))
    expect(mocks.jumps[mocks.jumps.length - 1]).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Finale' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back to top' }))
    expect(mocks.jumps[mocks.jumps.length - 1]).toBe(0)

    // Listen toggle.
    fireEvent.click(screen.getByRole('button', { name: /Northstar/ }))
    expect(mocks.music.toggle).toHaveBeenCalled()

    // FAQ dialog: open, question, focus, back, credits, backdrop close and FAQ close button.
    const faqButton = screen.getAllByRole('button', { name: 'FAQ' })[0]!
    fireEvent.click(faqButton)
    expect(mocks.dialogShown).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Who is StemProof for?' }))
    expect(screen.getByRole('button', { name: 'All questions' })).toBeTruthy()
    expect(screen.getByText(/Musicians publish stems/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'All questions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Credits' }))
    expect(screen.getByText(/AI-generated illustrations/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close FAQ' }))
    const dialog = document.querySelector('dialog')!
    fireEvent.click(dialog)
    expect(screen.getByText('Credits')).toBeTruthy()

    // Switch to compact layout via media query change and back.
    mocks.mql.matches = true
    act(() => {
      mocks.mqlListener!()
    })
    expect(document.querySelector('.m-landing')).toBeTruthy()
    mocks.mql.matches = false
    act(() => {
      mocks.mqlListener!()
    })
    expect(document.querySelector('.landing')).toBeTruthy()
  })

  it('drives the mobile layout controls, observer, audio keys, reports and dock', () => {
    mocks.mql.matches = true
    render(<Landing />)
    expect(document.querySelector('.m-landing')).toBeTruthy()
    expect(mocks.observed.length).toBeGreaterThan(0)

    // Hero and FAQ actions.
    fireEvent.click(screen.getByRole('button', { name: 'StemProof home' }))
    expect(mocks.scrollTo).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'FAQ' }))
    expect(mocks.dialogShown).toBe(1)

    // Intersection observer updates chapters, skips during ignore window, ignores missing index.
    mocks.now = 2000
    act(() => {
      mocks.ioCallback!([
        { isIntersecting: true, target: { dataset: { index: '3' } } },
        { isIntersecting: false, target: { dataset: { index: '4' } } },
        { isIntersecting: true, target: { dataset: { index: 'bad' } } },
      ])
    })
    expect(document.querySelector('.m-stage')!.getAttribute('data-chapter')).toBe('3')

    // Dock step jumps and ignores observer updates briefly.
    fireEvent.click(screen.getByRole('button', { name: /Scroll to Recut/ }))
    expect(mocks.scrollIntoView).toHaveBeenCalled()
    mocks.now = 2100
    act(() => {
      mocks.ioCallback!([{ isIntersecting: true, target: { dataset: { index: '5' } } }])
    })
    expect(document.querySelector('.m-stage')!.getAttribute('data-chapter')).toBe('4')
    mocks.now = 3000
    act(() => {
      mocks.ioCallback!([{ isIntersecting: true, target: { dataset: { index: '9' } } }])
    })
    expect(document.querySelector('.m-stage')!.getAttribute('data-chapter')).toBe('9')
    fireEvent.click(screen.getByRole('button', { name: 'Back to top' }))
    expect(mocks.scrollTo).toHaveBeenCalled()

    // Audio transport keys.
    fireEvent.click(screen.getByRole('button', { name: 'Cue original' }))
    expect(mocks.music.edition).toHaveBeenCalledWith(15)
    fireEvent.click(screen.getByRole('button', { name: 'Cue short version' }))
    expect(mocks.music.edition).toHaveBeenCalledWith(6)
    fireEvent.click(screen.getByRole('button', { name: 'Start tape' }))
    expect(mocks.music.toggle).toHaveBeenCalledWith(true)
    mocks.music.playing = false
    fireEvent.click(screen.getByRole('button', { name: 'Hold tape' }))
    mocks.music.playing = true
    fireEvent.click(screen.getByRole('button', { name: 'Hold tape' }))
    expect(mocks.music.toggle).toHaveBeenCalledWith(false)
    fireEvent.click(screen.getByRole('button', { name: 'Stop tape' }))
    expect(mocks.music.edition).toHaveBeenCalledWith(15, false)
    fireEvent.click(screen.getByRole('button', { name: /Play recut/ }))
    fireEvent.click(screen.getByRole('button', { name: /Play original/ }))
    fireEvent.click(screen.getByRole('button', { name: /Play mix|Pause|Resume|Retry audio/ }))

    // Handoff tabs.
    fireEvent.click(screen.getByRole('button', { name: 'Production' }))
    expect(document.querySelector('.m-sleeve-prod')!.className).toContain('is-active')
    fireEvent.click(screen.getByRole('button', { name: 'Listening' }))
    expect(document.querySelector('.m-sleeve-listen')!.className).toContain('is-active')
    fireEvent.click(screen.getByRole('button', { name: 'Review link' }))
    expect(screen.getByTestId('review-slip')).toBeTruthy()

    // Campaign discs and buttons.
    const discs = document.querySelectorAll('.m-disc-btn')
    expect(discs.length).toBe(2)
    fireEvent.click(discs[1]!)
    expect(screen.getByText(/Master B matches Campaign B/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Campaign A' }))
    expect(screen.getByText(/Master A matches Campaign A/)).toBeTruthy()

    // Report pass/mismatch tabs.
    fireEvent.click(screen.getByRole('button', { name: 'Mismatch' }))
    expect(screen.getByText(/The payment is valid/)).toBeTruthy()
    expect(document.querySelector('.m-fail')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }))
    expect(screen.getByText(/passes every check/)).toBeTruthy()
  })
})
