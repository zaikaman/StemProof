// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  recordingStorage: vi.fn(),
}))

vi.mock('./projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projects')>()),
  recordingStorage: controls.recordingStorage,
}))

import { RecordingStorage } from './RecordingStorage'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('shows local storage stats, handles quota, refresh and cleanup confirmation', async () => {
  controls.recordingStorage.mockResolvedValue({ bytes: 2 * 1024 * 1024, unused: 1024 * 1024 })
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { estimate: vi.fn(async () => ({ quota: 10 * 1024 * 1024, usage: 4 * 1024 * 1024 })) },
  })
  const confirm = vi.fn(() => false)
  ;(window as unknown as { confirm: (message: string) => boolean }).confirm = confirm
  const { container } = render(<RecordingStorage rows={[1]} />)
  const details = container.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('2 MiB'))
  expect(screen.getByRole('status').textContent).toContain('6 MiB')

  fireEvent.click(screen.getByRole('button', { name: /Refresh storage/ }))
  await waitFor(() => expect(controls.recordingStorage).toHaveBeenCalledWith(false))
  fireEvent.click(screen.getByRole('button', { name: /Remove unused audio/ }))
  expect(confirm).toHaveBeenCalledOnce()
  expect(controls.recordingStorage).not.toHaveBeenCalledWith(true)
  confirm.mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: /Remove unused audio/ }))
  await waitFor(() => expect(controls.recordingStorage).toHaveBeenCalledWith(true))

  // Missing quota estimate.
  Object.defineProperty(navigator, 'storage', { configurable: true, value: {} })
  fireEvent.click(screen.getByRole('button', { name: /Refresh storage/ }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Site quota unavailable'))

  // Storage failures show an alert without crashing.
  controls.recordingStorage.mockRejectedValueOnce(Error('blocked'))
  details.open = false
  fireEvent(details, new Event('toggle'))
  details.open = true
  fireEvent(details, new Event('toggle'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Could not access local audio'))
})
