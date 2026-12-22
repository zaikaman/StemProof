// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Mark, homeHref, studioHref } from './site'

test('Mark renders the stacked disc symbol', () => {
  const { container } = render(<Mark />)
  expect(container.querySelectorAll('ellipse')).toHaveLength(3)
})

test('links use directory indexes for file URLs', async () => {
  expect(studioHref).toBe('./studio/')
  expect(homeHref).toBe('../')
  vi.resetModules()
  vi.stubGlobal('location', { protocol: 'file:' })
  try {
    const fresh = await import('./site')
    expect(fresh.studioHref).toBe('./studio/index.html')
    expect(fresh.homeHref).toBe('../index.html')
  } finally {
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})
