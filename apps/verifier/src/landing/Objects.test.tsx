// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Recorder } from './Objects'

afterEach(() => cleanup())

describe('Recorder', () => {
  it('cues tapes, stops, starts and holds playback', () => {
    const music = {
      edition: vi.fn(),
      toggle: vi.fn(async () => {}),
      playing: false,
      duration: 30,
    }
    render(<Recorder music={music as never} active />)
    fireEvent.click(screen.getByTitle('Cue original'))
    expect(music.edition).toHaveBeenCalledWith(15)
    fireEvent.click(screen.getByTitle('Cue short version'))
    expect(music.edition).toHaveBeenCalledWith(6)
    fireEvent.click(screen.getByTitle('Stop tape'))
    expect(music.edition).toHaveBeenCalledWith(30, false)
    fireEvent.click(screen.getByTitle('Start tape'))
    expect(music.toggle).toHaveBeenCalledWith(true)
    music.playing = true
    fireEvent.click(screen.getByTitle('Stop tape'))
    fireEvent.click(screen.getByTitle('Hold tape'))
    expect(music.toggle).toHaveBeenCalledWith(false)
  })
})
