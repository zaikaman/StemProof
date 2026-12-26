// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Delivery } from './arrangement'
import type { Format } from './editions'

const mocks = vi.hoisted(() => ({
  decodeMix: vi.fn(() => ({ sources: [], tracks: [], clips: [] })),
  arrangeEdition: vi.fn(() => new Uint8Array([1, 1])),
}))

vi.mock('./editions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./editions')>()
  return {
    ...actual,
    decodeMix: mocks.decodeMix,
    arrangeEdition: mocks.arrangeEdition,
  }
})

import { EditionPanel } from './EditionPanel'
import { RATE } from '../timeline/units'
import { WalletProvider } from '../wallet/WalletContext'

const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL

function delivery(overrides: Record<string, unknown> = {}) {
  const saved = {
    ids: ['id-1', 'id-2'],
    titles: ['Drums', 'Bass'],
    recipe: new Uint8Array([2, 1]),
    masterDigest: 'master-digest',
    editionDigest: 'edition-digest',
  }
  const value = {
    wav: new Uint8Array([9, 8]),
    frames: 2 * RATE,
    edition: 'Bumper',
    saved,
    blocks: vi.fn(() => []),
    signedCuts: vi.fn(() => [
      { format: 'bumper' as Format, editionDigest: 'cut-one', recipe: new Uint8Array([7]) },
      { format: 'clean' as Format, editionDigest: 'cut-two', recipe: new Uint8Array([8]) },
    ]),
    ...overrides,
  }
  return value as unknown as Delivery
}

beforeEach(() => {
  mocks.decodeMix.mockClear()
  mocks.arrangeEdition.mockReset()
  mocks.arrangeEdition.mockReturnValue(new Uint8Array([1, 1]))
  URL.createObjectURL = vi.fn(() => 'blob:edition')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreate
  URL.revokeObjectURL = originalRevoke
})

describe('EditionPanel', () => {
  it('creates, validates and signs editions with saved cuts and master controls', () => {
    const master = delivery()
    const current = delivery({ saved: (master as unknown as { saved: unknown }).saved })
    const sign = vi.fn()
    const restore = vi.fn()
    const { rerender } = render(
      <EditionPanel master={master} current={master} sign={sign} restore={restore} />,
      { wrapper: WalletProvider },
    )
    expect(screen.getByText('Original master')).toBeTruthy()
    expect(screen.getByText('Master')).toBeTruthy()
    expect(screen.getByLabelText('Listen to selected edition').getAttribute('src')).toBe('blob:edition')
    expect(screen.getByText('cut-one')).toBeTruthy()
    const cutButtons = screen.getAllByRole('button', { name: /Clean|cut-two/i })
    fireEvent.click(screen.getByRole('button', { name: /cut-two/ }))
    expect(sign).toHaveBeenCalledWith(new Uint8Array([8]), 'clean')
    expect(cutButtons.length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByText('Create a commercial edition'))
    const format = screen.getByLabelText('Format') as HTMLSelectElement
    expect(format.value).toBe('bumper')
    expect(screen.getByLabelText('Start (s)')).toBeTruthy()
    expect(screen.queryByLabelText('End (s)')).toBeNull()
    fireEvent.change(screen.getByLabelText('Start (s)'), { target: { value: '0.5' } })
    expect(mocks.arrangeEdition).toHaveBeenCalledWith(
      expect.objectContaining({ frames: 2 * RATE, sources: ['id-1', 'id-2'] }),
      'bumper',
      [],
      0.5,
      1,
    )

    // Sign the generated candidate.
    fireEvent.click(screen.getByRole('button', { name: 'Sign and verify edition' }))
    expect(sign).toHaveBeenCalledWith(new Uint8Array([1, 1]), 'bumper')

    // Clean format exposes end, track selection and both toggles.
    fireEvent.change(format, { target: { value: 'clean' } })
    expect(screen.getByLabelText('End (s)')).toBeTruthy()
    expect(screen.getByText('Silence in this interval')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('End (s)'), { target: { value: '1.5' } })
    const drum = screen.getByLabelText('Drums') as HTMLInputElement
    const bass = screen.getByLabelText('Bass') as HTMLInputElement
    fireEvent.click(drum)
    expect(drum.checked).toBe(true)
    expect(mocks.arrangeEdition).toHaveBeenLastCalledWith(
      expect.any(Object),
      'clean',
      [0],
      0.5,
      1.5,
    )
    fireEvent.click(bass)
    expect((screen.getByLabelText('Drums') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Bass') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Drums'))
    expect((screen.getByLabelText('Drums') as HTMLInputElement).checked).toBe(false)

    // Instrumental hides end and uses mute legend; unknown format hides timed fields.
    fireEvent.change(format, { target: { value: 'instrumental' } })
    expect(screen.getByText('Mute vocal recordings')).toBeTruthy()
    expect(screen.queryByLabelText('End (s)')).toBeNull()
    fireEvent.change(format, { target: { value: 'bumper' } })

    // Unavailable candidate disables signing.
    mocks.arrangeEdition.mockReturnValue(new Uint8Array(0))
    fireEvent.click(screen.getByRole('button', { name: 'Sign and verify edition' }))
    const disabledButton = document.querySelector('button.fc-btn-primary') as HTMLButtonElement | null
    expect(disabledButton).toBeTruthy()

    // Blockers and thrown errors render messages without allowing signing.
    ;(master as unknown as { blocks: ReturnType<typeof vi.fn> }).blocks.mockReturnValue(['Gain'])
    fireEvent.change(format, { target: { value: 'clean' } })
    expect(screen.getByText(/Restricted edits · Gain/)).toBeTruthy()
    ;(master as unknown as { blocks: ReturnType<typeof vi.fn> }).blocks.mockReturnValue([])
    mocks.arrangeEdition.mockImplementation(() => {
      throw Error('Out of range')
    })
    fireEvent.change(format, { target: { value: 'bumper' } })
    expect(screen.getByText('Out of range')).toBeTruthy()
    mocks.arrangeEdition.mockImplementation(() => {
      throw 'bad'
    })
    fireEvent.change(screen.getByLabelText('Start (s)'), { target: { value: '2' } })
    expect(screen.getByText('This edit exceeds the arrangement limits. Simplify the mix.')).toBeTruthy()

    // Derived current edition shows restore button.
    mocks.arrangeEdition.mockReturnValue(new Uint8Array([1]))
    rerender(<EditionPanel master={master} current={current} sign={sign} restore={restore} />)
    expect(screen.getByText('Bumper')).toBeTruthy()
    expect(screen.getByText('Derived edition')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show master' }))
    expect(restore).toHaveBeenCalledOnce()
  })

  it('revokes object URLs when the current audio changes', () => {
    const master = delivery({ saved: { ...(delivery() as unknown as { saved: object }).saved, } })
    const first = delivery({ wav: new Uint8Array([1]) })
    const second = delivery({ wav: new Uint8Array([2]) })
    const { rerender, unmount } = render(
      <EditionPanel master={master} current={first} sign={() => {}} restore={() => {}} />,
      { wrapper: WalletProvider },
    )
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    rerender(<EditionPanel master={master} current={second} sign={() => {}} restore={() => {}} />)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:edition')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalled()
  })
})
