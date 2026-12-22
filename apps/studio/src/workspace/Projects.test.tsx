// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  archiveMix: vi.fn(async () => {}),
}))

vi.mock('../timeline/projects', () => ({
  list: mocks.list,
  archiveMix: mocks.archiveMix,
}))
vi.mock('../audio/arrange', () => ({ duration: () => 48000 }))
vi.mock('../catalog/RecordingCover', () => ({ RecordingCover: () => null }))
vi.mock('../timeline/Overview', () => ({ Overview: () => null }))

import Projects from './Projects'

function project(id: string, name: string, archived: boolean) {
  return {
    id,
    name,
    revision: 1,
    parent: '',
    updated: archived ? 100 : 200,
    archivedAt: archived ? '2026-01-01T00:00:00.000Z' : undefined,
    licensing: { client: 'Client', campaign: 'Camp' },
    session: {
      sources: [{ id: 'source-' + id, name: 'Take.wav', frames: 48000, channels: 1, pcm: new Int16Array(8) }],
      tracks: [{ label: 'Track', gain: 1, pan: 0, mute: false }],
      clips: [{ source: 0, track: 0, from: 0, to: 48000, start: 0 }],
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => cleanup())

describe('Projects', () => {
  it('clears search from the toolbar and empty state', async () => {
    mocks.list.mockResolvedValueOnce([project('active', 'Active Mix', false)])
    render(<Projects onArchive={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('Active Mix')).toBeTruthy())
    const search = screen.getByLabelText('Search projects')
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.getByText('No matching projects.')).toBeTruthy()
    fireEvent.click(document.querySelector('.proj-empty-panel button')!)
    expect((search as HTMLInputElement).value).toBe('')
    await waitFor(() => expect(screen.getByText('Active Mix')).toBeTruthy())
    fireEvent.change(search, { target: { value: 'active' } })
    fireEvent.click(document.querySelector('.proj-tools button')!)
    expect((search as HTMLInputElement).value).toBe('')
  })

  it('switches from the empty active state to archived projects', async () => {
    mocks.list.mockResolvedValueOnce([project('archived', 'Archived Mix', true)])
    render(<Projects onArchive={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('Show archived')).toBeTruthy())
    expect(screen.queryByText('Archived Mix')).toBeNull()
    fireEvent.click(screen.getByText('Show archived'))
    await waitFor(() => expect(screen.getByText('Archived Mix')).toBeTruthy())
  })
})
