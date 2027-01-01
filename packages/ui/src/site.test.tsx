// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Mark, homeHref, rootHref, studioHref } from './site'
import { navigation } from './Journey'

afterEach(() => {
  cleanup()
  document.querySelector('meta[name="stemproof-root"]')?.remove()
})

test('Mark renders the stacked disc symbol', () => {
  const { container } = render(<Mark />)
  expect(container.querySelectorAll('ellipse')).toHaveLength(3)
})

test('rootHref and navigation resolve root routes when stemproof-root meta is present', () => {
  expect(rootHref('#home')).toBe('#home')
  expect(rootHref('verify')).toBe('#verify')
  expect(navigation('studio').flatMap((g) => g.items).find((i) => i.id === 'verify')?.href).toBe('#verify')

  const meta = document.createElement('meta')
  meta.name = 'stemproof-root'
  meta.content = '../'
  document.head.appendChild(meta)

  expect(rootHref('#home')).toBe('../#home')
  const items = navigation('studio').flatMap((g) => g.items)
  expect(items.find((i) => i.id === 'verify')?.href).toBe('../#verify')
  expect(items.find((i) => i.id === 'listen')?.href).toBe('../#listen')
  expect(items.find((i) => i.id === 'developers')?.href).toBe('../#developers')
  expect(items.find((i) => i.id === 'studio')?.href).toBe('#studio')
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
    const meta = document.createElement('meta')
    meta.name = 'stemproof-root'
    meta.content = '../'
    document.head.appendChild(meta)
    expect(fresh.rootHref('#verify')).toBe('../index.html#verify')
  } finally {
    vi.unstubAllGlobals()
    vi.resetModules()
  }
})
