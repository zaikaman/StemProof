// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type SessionShot = {
  reviews: Record<string, unknown>
  error: string
  replace: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  session: null as unknown as SessionShot,
}))

vi.mock('./session', () => ({ useSession: () => mocks.session }))
vi.mock('./Findings', () => ({ StatusWord: ({ status }: { status: string }) => <span>{status}</span> }))

import { Scenarios } from './Scenarios'

function sessionFixture(overrides: Record<string, unknown> = {}) {
  return {
    reviews: {
      a: {
        result: {
          report: {
            overall: 'pass',
            context: { orderDigest: 'order-1', transfers: [{ id: 1 }, { id: 2 }, { id: 3 }] },
            findings: [{ check: 'settlement', reason: 'OTHER', status: 'pass' }],
          },
          audio: { master: new Uint8Array([1, 2, 3, 4]), masterOffset: 2 },
        },
      },
    },
    error: '',
    replace: vi.fn(),
    ...overrides,
  }
}

type FilesFixture = {
  'wav-a': File
  brief: File
  policy: File
  validators: File
  backup?: File
  recut?: File
  stripped?: File
}

function filesFixture(overrides: Record<string, unknown> = {}): FilesFixture {
  return {
    'wav-a': new File(['wav'], 'Master A.wav'),
    brief: new File([JSON.stringify({ campaignId: 'c', recipientId: 'r', label: 'Brief' })], 'brief.json'),
    policy: new File(['{}'], 'policy.json'),
    validators: new File(['v'], 'validators.toml'),
    ...overrides,
  } as FilesFixture
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.session = sessionFixture()
})
afterEach(() => cleanup())

describe('Scenarios', () => {
  it('loads extras and applies recut, recipient and stripped scenarios or shows errors', async () => {
    const recut = new File(['recut'], 'Recut.wav')
    const stripped = new File(['stripped'], 'Stripped.wav')
    const loadExtras = vi.fn(async () => ({ recut, stripped }))
    const files = filesFixture({ backup: new File(['backup'], 'backup.stpf') })
    render(<Scenarios files={files as never} order="order-1" campaign="Northstar Spring" loadExtras={loadExtras} />)
    expect(screen.getByText('Try another scenario · Northstar Spring')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByText('Check a six-second cut'))
    })
    await waitFor(() => expect(loadExtras).toHaveBeenCalled())
    expect(mocks.session.replace).toHaveBeenCalledWith(expect.objectContaining({ 'wav-a': recut, 'backup-a': files.backup }))
    expect(screen.getByText('Restore original')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByText('Change the source recipient'))
    })
    await waitFor(() => expect(mocks.session.replace).toHaveBeenCalledWith(expect.objectContaining({ brief: expect.any(File) })))
    const call = mocks.session.replace.mock.calls.at(-1)![0] as { brief: File }
    const payload = JSON.parse(await call.brief.text()) as { recipientId: string }
    expect(payload.recipientId).toMatch(/^[a-f0-9]{64}$/)

    await act(async () => {
      fireEvent.click(screen.getByText('Remove embedded evidence'))
    })
    await waitFor(() => expect(mocks.session.replace).toHaveBeenCalledWith(expect.objectContaining({ 'wav-a': stripped })))

    // Restore original clears the selection.
    fireEvent.click(screen.getByText('Restore original'))
    expect(mocks.session.replace).toHaveBeenLastCalledWith({})
    expect(screen.queryByText('Restore original')).toBeNull()

    // Missing extras gives a preparation error.
    cleanup()
    const noExtras = render(<Scenarios files={files as never} order="order-1" />)
    await act(async () => {
      fireEvent.click(screen.getByText('Check a six-second cut'))
    })
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Could not prepare the comparison. Reopen the example.'))
    noExtras.unmount()
  })

  it('handles live campaign/sample scenarios, status findings and mismatches', async () => {
    mocks.session = sessionFixture({
      reviews: {
        a: {
          result: {
            report: {
              overall: 'fail',
              context: { orderDigest: 'order-1', transfers: [{ id: 1 }, { id: 2 }, { id: 3 }] },
              findings: [
                { check: 'structure', reason: 'CAMPAIGN_MISMATCH', status: 'fail' },
                { check: 'structure', reason: 'PCM_MISMATCH', status: 'fail' },
                { check: 'structure', reason: 'RECIPIENT_MISMATCH', status: 'fail' },
                { check: 'settlement', reason: 'OTHER', status: 'pass' },
              ],
            },
            audio: { master: new Uint8Array([1, 2, 3, 4]), masterOffset: 2 },
          },
        },
      },
      replace: vi.fn(),
    })
    const files = filesFixture({
      recut: new File(['recut'], 'Recut.wav'),
      stripped: new File(['stripped'], 'Stripped.wav'),
    })
    const live = {
      audio: { master: new Uint8Array([10, 20, 30, 40]), masterOffset: 2 },
    }
    render(<Scenarios files={files as never} order="order-1" live={live as never} />)
    expect(screen.getByText('Try another scenario')).toBeTruthy()
    expect(screen.getByText('Change campaign')).toBeTruthy()
    expect(screen.getByText('Change one sample')).toBeTruthy()
    expect(screen.queryByText('Check a six-second cut')).toBeNull()

    await act(async () => {
      fireEvent.click(screen.getByText('Change campaign'))
    })
    await waitFor(() => expect(mocks.session.replace).toHaveBeenCalled())
    const campaignCall = mocks.session.replace.mock.calls.at(-1)![0] as { brief: File }
    const campaignBrief = JSON.parse(await campaignCall.brief.text()) as { campaignId: string }
    expect(campaignBrief.campaignId).toMatch(/^[a-f0-9]{64}$/)
    expect(screen.getByRole('status').textContent).toContain('The signed campaign differs from this test brief.')

    await act(async () => {
      fireEvent.click(screen.getByText('Change one sample'))
    })
    await waitFor(() => expect(mocks.session.replace).toHaveBeenCalledWith(expect.objectContaining({ 'wav-a': expect.any(File) })))
    expect(screen.getByRole('status').textContent).toContain('The altered copy fails audio verification.')

    cleanup()
    mocks.session = sessionFixture({
      reviews: {
        a: {
          result: {
            report: {
              overall: 'fail',
              context: { orderDigest: 'order-1', transfers: [{ id: 1 }, { id: 2 }, { id: 3 }] },
              findings: [
                { check: 'structure', reason: 'RECIPIENT_MISMATCH', status: 'fail' },
                { check: 'settlement', reason: 'OTHER', status: 'pass' },
                { check: 'structure', reason: 'EVIDENCE_MISSING', status: 'fail' },
                { check: 'structure', reason: 'CAMPAIGN_MISMATCH', status: 'fail' },
                { check: 'structure', reason: 'PCM_MISMATCH', status: 'fail' },
              ],
            },
            audio: { master: new Uint8Array([1]), masterOffset: 0 },
          },
        },
      },
      replace: vi.fn(),
    })
    cleanup()
    const loaded = render(<Scenarios files={files as never} order="order-1" live={live as never} />)
    // Campaign, sample and recipient actions all run against the failing report.
    await act(async () => {
      fireEvent.click(loaded.getByText('Change campaign'))
    })
    await waitFor(() => expect(loaded.getByRole('status').textContent).toContain('The signed campaign differs'))
    expect(loaded.getByText(/Three payment transfers verified/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(loaded.getByText('Change one sample'))
    })
    await waitFor(() => expect(loaded.getByRole('status').textContent).toContain('The altered copy fails audio verification.'))
    await act(async () => {
      fireEvent.click(loaded.getByText('Change the source recipient'))
    })
    await waitFor(() => expect(loaded.getByText(/Keep the private licensed WAV/)).toBeTruthy())
  })

  it('shows loading and session error states', () => {
    mocks.session = sessionFixture({ reviews: { a: { loading: true } }, error: 'Session failed' })
    render(<Scenarios files={filesFixture() as never} order={null} />)
    expect(screen.getByRole('status').textContent).toContain('Session failed')
    cleanup()
    mocks.session = sessionFixture({ reviews: { a: { loading: true } } })
    const { getByText, getByRole } = render(<Scenarios files={filesFixture() as never} order={null} />)
    act(() => {
      fireEvent.click(getByText('Change the source recipient'))
    })
    expect(getByRole('status').textContent).toBe('')
  })
})
