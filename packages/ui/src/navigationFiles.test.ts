import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openEditor, takeEditorFiles } from './editorFiles'
import { openVerifier, takeVerifierFiles } from './verifierFiles'

const make = (name = 'a.wav') => new File(['x'], name)
const editorFiles = () => ({ wav: make(), brief: make('b.json'), policy: make('p.json'), validators: make('v.toml') })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('location', { hash: '' })
  vi.stubGlobal('window', { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('cross-view file handoff', () => {
  it('passes editor files once and clears them after use', () => {
    const files = editorFiles()
    openEditor(files)
    expect(location.hash).toBe('#editor')
    expect(takeEditorFiles()).toBe(files)
    expect(takeEditorFiles()).toBeUndefined()
  })

  it('expires pending editor files after thirty seconds', () => {
    openEditor(editorFiles())
    vi.advanceTimersByTime(30000)
    expect(takeEditorFiles()).toBeUndefined()
  })

  it('keeps a newer editor handoff when the old timeout fires', () => {
    openEditor(editorFiles())
    vi.advanceTimersByTime(1000)
    const next = editorFiles()
    openEditor(next)
    vi.advanceTimersByTime(29000)
    expect(takeEditorFiles()).toBe(next)
  })

  it('passes a single WAV or a full verifier input', () => {
    const wav = make()
    openVerifier(wav)
    expect(location.hash).toBe('verify')
    expect(takeVerifierFiles()).toEqual({ wav, origin: 'studio' })
    const full = { origin: 'review' as const, wav, brief: make('b.json') }
    openVerifier(full)
    expect(takeVerifierFiles()).toBe(full)
    expect(takeVerifierFiles()).toBeUndefined()
  })

  it('expires pending verifier files after thirty seconds and keeps newer ones', () => {
    openVerifier(make())
    vi.advanceTimersByTime(30000)
    expect(takeVerifierFiles()).toBeUndefined()
    const newer = make('b.wav')
    openVerifier(make())
    vi.advanceTimersByTime(1000)
    openVerifier(newer)
    vi.advanceTimersByTime(29000)
    expect(takeVerifierFiles()).toEqual({ wav: newer, origin: 'studio' })
  })
})
