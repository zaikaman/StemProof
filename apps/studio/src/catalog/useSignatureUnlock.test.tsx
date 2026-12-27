// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useSignatureUnlock } from './useSignatureUnlock'

function Harness({ onReady }: { onReady: (unlock: (label: string) => Promise<string>) => void }) {
  const { unlock, dialog } = useSignatureUnlock()
  onReady(unlock)
  return <div>{dialog}</div>
}

afterEach(cleanup)

describe('useSignatureUnlock', () => {
  it('resolves the entered passphrase on submit and clears the dialog', async () => {
    let unlock!: (label: string) => Promise<string>
    render(<Harness onReady={(fn) => { unlock = fn }} />)

    const pending = unlock('this edition')
    expect(await screen.findByText('Sign this edition')).toBeTruthy()

    const input = screen.getByLabelText('Key passphrase') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'correct horse battery staple' } })
    fireEvent.click(screen.getByRole('button', { name: 'Unlock and sign' }))

    await expect(pending).resolves.toBe('correct horse battery staple')
    await waitFor(() => expect(screen.queryByText('Sign this edition')).toBeNull())
  })

  it('rejects a second concurrent request until the first finishes', async () => {
    let unlock!: (label: string) => Promise<string>
    render(<Harness onReady={(fn) => { unlock = fn }} />)

    const first = unlock('the private license')
    await screen.findByText('Sign the private license')

    await expect(unlock('another item')).rejects.toThrow('Finish the open signing request first.')

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await expect(first).rejects.toThrow('Signing cancelled. The existing order is unchanged.')
    await waitFor(() => expect(screen.queryByText('Sign the private license')).toBeNull())
  })

  it('cancels the pending signing promise when dismissed or unmounted', async () => {
    let unlock!: (label: string) => Promise<string>
    const view = render(<Harness onReady={(fn) => { unlock = fn }} />)

    const pending = unlock('this edition')
    await screen.findByText('Sign this edition')
    view.unmount()

    await expect(pending).rejects.toThrow('Signing cancelled. The existing order is unchanged.')
  })
})
