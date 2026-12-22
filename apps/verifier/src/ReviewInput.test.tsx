// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@stemproof/ui/site', () => ({ Mark: () => <span data-testid="mark" /> }))
vi.mock('@stemproof/ui', () => ({
  IconUpload: () => <span />,
  IconX: () => <span />,
  LoadingNote: ({ label }: { label: string }) => <p data-testid="loading">{label}</p>,
  SoundField: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  StatusBadge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}))

import { ReviewInput } from './ReviewInput'

function file(name: string) {
  return new File(['x'], name, { type: 'audio/wav' })
}

function sessionFixture(overrides: Record<string, unknown> = {}) {
  return {
    files: { 'wav-a': file('master.wav') },
    reviews: {},
    error: '',
    paused: false,
    select: vi.fn(),
    source: vi.fn(() => 'Delivery'),
    ...overrides,
  }
}

afterEach(() => cleanup())

describe('ReviewInput', () => {
  it('opens a WAV, shows drop states, and handles drag and drop routing', () => {
    const session = sessionFixture()
    const { container, rerender } = render(
      <ReviewInput slot="a" session={session as never} opening />,
    )
    const root = container.querySelector('.master-slot') as HTMLElement
    expect(screen.getByText('Open WAV')).toBeTruthy()
    fireEvent.dragOver(root)
    expect(root.className).toContain('over')
    fireEvent.dragLeave(root)
    expect(root.className).not.toContain('over')
    fireEvent.change(screen.getByTestId('wav-a'), { target: { files: [file('picked.wav')] } })
    expect(session.select).toHaveBeenCalledWith('wav-a', expect.any(File))

    rerender(<ReviewInput slot="a" session={session as never} active />)
    expect(screen.getByText('master.wav')).toBeTruthy()
    expect(screen.getByText('Replace')).toBeTruthy()
    expect(root.className).toContain('active')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Master A' }))
    expect(session.select).toHaveBeenLastCalledWith('wav-a')

    // Drop with multiple files is ignored.
    session.select.mockClear()
    const drop = (files: File[]) => {
      fireEvent.drop(root, { dataTransfer: { files } })
    }
    drop([file('a.wav'), file('b.wav')])
    expect(session.select).not.toHaveBeenCalled()
    // Sidecar backups route to the backup slot and stop propagation.
    const sidecar = new File(['x'], 'evidence.stpf')
    drop([sidecar])
    expect(session.select).toHaveBeenCalledWith('backup-a', sidecar)
    // Campaign/review files are ignored.
    session.select.mockClear()
    drop([new File(['{}'], 'brief.json')])
    expect(session.select).not.toHaveBeenCalled()
    // WAV drops route to the slot.
    const wav = file('dropped.wav')
    drop([wav])
    expect(session.select).toHaveBeenCalledWith('wav-a', wav)
  })

  it('shows backup rows, missing/unsupported evidence and status messages', () => {
    const backup = new File(['x'], 'backup.stpf')
    const session = sessionFixture({
      files: { 'wav-a': file('master.wav'), 'backup-a': backup },
      reviews: {
        a: {
          result: {
            report: { findings: [{ check: 'structure', reason: 'EVIDENCE_MISSING' }] },
            audio: {},
          },
        },
      },
    })
    const { rerender } = render(<ReviewInput slot="a" session={session as never} />)
    expect(screen.getByText('Evidence missing')).toBeTruthy()
    expect(screen.getByText('Replace private evidence backup')).toBeTruthy()
    expect(screen.getByText('backup.stpf')).toBeTruthy()
    fireEvent.change(screen.getByTestId('backup-a'), { target: { files: [file('new.stpf')] } })
    expect(session.select).toHaveBeenCalledWith('backup-a', expect.any(File))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Master A backup' }))
    expect(session.select).toHaveBeenLastCalledWith('backup-a')

    // Unsupported version and optional backup row.
    rerender(
      <ReviewInput
        slot="a"
        session={{
          ...session,
          files: { 'wav-a': file('master.wav') },
          reviews: {
            a: {
              result: {
                report: { findings: [{ check: 'structure', reason: 'UNSUPPORTED_VERSION' }] },
                audio: { master: new Uint8Array([1]) },
              },
            },
          },
        } as never}
      />,
    )
    expect(screen.getByText('Unsupported version')).toBeTruthy()
    expect(screen.getByText('Add private evidence backup (optional)')).toBeTruthy()

    // Review error state.
    rerender(
      <ReviewInput
        slot="a"
        session={{ ...session, reviews: { a: { error: 'Cannot verify this WAV.' } } } as never}
      />,
    )
    expect(screen.getByRole('alert').textContent).toBe('Cannot verify this WAV.')

    // Paused state.
    rerender(
      <ReviewInput
        slot="a"
        session={{ ...session, reviews: {}, paused: true } as never}
      />,
    )
    expect(screen.getByRole('status').textContent).toContain('Review paused.')

    // Loading state and empty compare slot.
    rerender(
      <ReviewInput
        slot="b"
        session={{ ...session, files: { 'wav-b': file('compare.wav') }, reviews: {} } as never}
      />,
    )
    expect(screen.getByTestId('loading').textContent).toBe('Checking Master B…')
    expect(screen.getByRole('button', { name: 'Cancel Master B' })).toBeTruthy()

    // Empty slot displays Compare WAV label and no backup row until backup or missing.
    rerender(
      <ReviewInput slot="b" session={{ ...session, files: {}, reviews: {} } as never} />,
    )
    expect(screen.getAllByText('Compare WAV').length).toBeGreaterThan(0)
    expect(screen.queryByTestId('backup-b')).toBeNull()

    // Backup input while missing allows adding a backup for slot B.
    rerender(
      <ReviewInput
        slot="b"
        session={sessionFixture({
          files: {},
          reviews: {
            b: {
              result: {
                report: { findings: [{ check: 'structure', reason: 'EVIDENCE_MISSING' }] },
              },
            },
          },
        }) as never}
      />,
    )
    expect(screen.getByText('Add private evidence backup')).toBeTruthy()
    fireEvent.change(screen.getByTestId('backup-b'), { target: { files: [file('b.stpf')] } })
    expect(session.select).toHaveBeenCalled()
  })
})
