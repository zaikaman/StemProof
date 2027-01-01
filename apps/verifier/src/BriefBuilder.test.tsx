// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  utcInputToUnixSeconds: vi.fn((value: string) => (value ? '1700000000' : '')),
  createObjectURL: vi.fn(() => 'blob:brief'),
  revokeObjectURL: vi.fn(),
}))

vi.mock('@stemproof/ui', () => {
  const Dialog = {
    Root: ({ children, onOpenChange }: { children: React.ReactNode; onOpenChange?: (open: boolean) => void }) => (
      <div>{children}<button type="button" onClick={() => onOpenChange?.(false)}>Mock close</button></div>
    ),
    Trigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Overlay: () => null,
    Content: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
  }
  return {
    Dialog,
    IconX: () => <span />,
    IconSliders: () => <span />,
    SleevePrint: ({ id }: { id: string }) => <span data-testid="sleeve">{id}</span>,
    utcInputToUnixSeconds: mocks.utcInputToUnixSeconds,
    formatUtcSeconds: (value: unknown) => String(value),
  }
})

import { BriefBuilder } from './BriefBuilder'

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(URL, 'createObjectURL').mockImplementation(mocks.createObjectURL)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(mocks.revokeObjectURL)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('BriefBuilder', () => {
  it('validates and downloads a fresh campaign brief, then resets it', async () => {
    const onApply = vi.fn()
    render(<BriefBuilder onApply={onApply} initial />)
    const submit = screen.getByRole('button', { name: 'Download campaign brief' })

    fireEvent.submit(submit.closest('form')!)
    expect(screen.getByRole('alert').textContent).toBe('Enter a campaign name and client.')

    const label = screen.getByLabelText('Campaign label')
    const client = screen.getByLabelText('Client name')
    fireEvent.change(label, { target: { value: 'Launch · Bad' } })
    fireEvent.change(client, { target: { value: 'Client' } })
    fireEvent.submit(submit.closest('form')!)
    expect(screen.getByRole('alert').textContent).toBe('Remove the middle dot separator from the campaign and client names.')

    fireEvent.change(label, { target: { value: 'Autumn Launch' } })
    fireEvent.change(client, { target: { value: 'Client' } })
    fireEvent.submit(submit.closest('form')!)
    expect(screen.getByRole('alert').textContent).toBe('Select a valid UTC use date.')

    const date = screen.getByLabelText('Intended use date and time (UTC)')
    expect((date as HTMLInputElement).type).toBe('text')
    fireEvent.change(date, { target: { value: '2030-02-31T00:00:00' } })
    fireEvent.submit(submit.closest('form')!)
    expect(screen.getByRole('alert').textContent).toBe('Select a valid UTC use date.')

    fireEvent.change(date, { target: { value: 'not-a-date' } })
    fireEvent.submit(submit.closest('form')!)
    expect(screen.getByRole('alert').textContent).toBe('Enter a valid UTC date and time (YYYY-MM-DDTHH:MM:SS).')

    fireEvent.change(date, { target: { value: '2030-01-01 00:00:00Z' } })
    fireEvent.submit(submit.closest('form')!)
    expect(mocks.utcInputToUnixSeconds).toHaveBeenCalledWith('2030-01-01T00:00:00')
    fireEvent.click(screen.getByText('Start another brief'))

    fireEvent.change(label, { target: { value: 'Autumn Launch' } })
    fireEvent.change(client, { target: { value: 'Client' } })
    fireEvent.change(date, { target: { value: '2030-01-01T00:00' } })
    // Once issued the label and client become read-only and a hint appears.
    fireEvent.submit(submit.closest('form')!)
    expect(mocks.utcInputToUnixSeconds).toHaveBeenCalledWith('2030-01-01T00:00')
    expect(screen.getByRole('status').textContent).toContain('Keep this brief and send a copy to the producer')
    expect((label as HTMLInputElement).readOnly).toBe(true)
    expect(screen.getByText('Start another brief')).toBeTruthy()
    fireEvent.click(screen.getByText('Start another brief'))
    expect(screen.queryByRole('status')).toBeNull()
    expect((label as HTMLInputElement).value).toBe('')

    // Toggle mode buttons and open/close state handlers.
    fireEvent.click(screen.getByText('Existing IDs'))
    expect(screen.getByText('Existing IDs').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByText('New campaign'))
    expect(screen.getByText('New campaign').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByText('Mock close'))
    expect(onApply).not.toHaveBeenCalled()
  })

  it('validates existing IDs, applies a brief, downloads JSON and reports errors', () => {
    const onApply = vi.fn()
    render(<BriefBuilder onApply={onApply} initial existing />)
    const submit = screen.getByRole('button', { name: 'Apply brief' })
    const form = submit.closest('form')!

    fireEvent.submit(form)
    expect(screen.getByRole('alert').textContent).toContain('120 characters')

    const label = screen.getByLabelText('Campaign label')
    fireEvent.change(label, { target: { value: 'Existing Campaign' } })
    const campaign = screen.getByLabelText('Campaign ID (64 hex characters)')
    const recipient = screen.getByLabelText('Recipient ID (64 hex characters)')
    const date = screen.getByLabelText('Intended use date and time (UTC)')
    fireEvent.change(date, { target: { value: '2030-01-01T00:00' } })
    fireEvent.change(campaign, { target: { value: 'abc' } })
    fireEvent.change(recipient, { target: { value: 'b'.repeat(64) } })
    fireEvent.submit(form)
    expect(screen.getByRole('alert').textContent).toBe('Campaign ID must be 64 lowercase hex characters.')
    fireEvent.change(campaign, { target: { value: 'A'.repeat(64) } })
    fireEvent.change(recipient, { target: { value: 'z'.repeat(64) } })
    fireEvent.submit(form)
    expect(screen.getByRole('alert').textContent).toBe('Recipient ID must be 64 lowercase hex characters.')
    fireEvent.change(campaign, { target: { value: 'a'.repeat(64) } })
    fireEvent.change(recipient, { target: { value: 'b'.repeat(64) } })
    fireEvent.submit(form)
    expect(onApply).toHaveBeenCalledWith(expect.any(File))
    const file = onApply.mock.calls[0]![0] as File
    expect(file.name).toBe('brief-aaaaaaaa.json')
    expect(onApply).toHaveBeenCalledTimes(1)

    // Download JSON secondary button.
    fireEvent.click(screen.getByText('Download JSON'))
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled()

    // Missing date error for existing IDs.
    fireEvent.change(date, { target: { value: '' } })
    fireEvent.submit(form)
    expect(screen.getByRole('alert').textContent).toBe('Select a valid UTC use date.')

    // Non-Error failure fallback on submit: mock createObjectURL throws string.
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw 'boom'
    })
    fireEvent.change(date, { target: { value: '2030-01-01T00:00' } })
    fireEvent.click(screen.getByText('Download JSON'))
    expect(screen.getByRole('alert').textContent).toBe('Check brief fields.')
  })
})
