// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  applyStoredTheme,
  getStoredSidebarCollapsed,
  getStoredTheme,
  restorePreferences,
  useSidebarCollapsed,
  useTheme,
} from './theme'

const media = window.matchMedia

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.className = ''
  document.documentElement.style.colorScheme = ''
  restorePreferences('light', false)
})

afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(window, 'matchMedia', { value: media, configurable: true, writable: true })
})

describe('theme preference helpers', () => {
  test('read the remembered value before storage', () => {
    restorePreferences('dark', true)
    expect(getStoredTheme()).toBe('dark')
    expect(applyStoredTheme()).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.style.colorScheme).toBe('dark')
    expect(getStoredSidebarCollapsed()).toBe(true)
    restorePreferences('light', false)
    expect(getStoredTheme()).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  test('read stored light and dark themes and sidebar state', () => {
    window.localStorage.setItem('stemproof-theme', 'dark')
    window.localStorage.setItem('stemproof-sidebar', 'collapsed')
    restorePreferences('light', false)
    // restorePreferences remembers the argument, so read fresh stored values with a new module.
    vi.resetModules()
    return import('./theme').then((fresh) => {
      expect(fresh.getStoredTheme()).toBe('dark')
      expect(fresh.getStoredSidebarCollapsed()).toBe(true)
      window.localStorage.setItem('stemproof-theme', 'light')
      window.localStorage.setItem('stemproof-sidebar', 'expanded')
      expect(fresh.getStoredTheme()).toBe('light')
      expect(fresh.getStoredSidebarCollapsed()).toBe(false)
    })
  })

  test('fall back to the media query and default sidebar state', () => {
    window.localStorage.setItem('stemproof-theme', 'unknown')
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => ({ matches: true })),
      configurable: true,
      writable: true,
    })
    vi.resetModules()
    return import('./theme').then((fresh) => {
      expect(fresh.getStoredTheme()).toBe('dark')

      const dark = window.matchMedia
      Object.defineProperty(window, 'matchMedia', {
        value: vi.fn(() => ({ matches: false })),
        configurable: true,
        writable: true,
      })
      vi.resetModules()
      return import('./theme').then((again) => {
        expect(again.getStoredTheme()).toBe('light')
        Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true, writable: true })
        vi.resetModules()
        return import('./theme').then((missing) => {
          expect(missing.getStoredTheme()).toBe('light')
          expect(window.matchMedia).toBeUndefined()
        }).finally(() => {
          Object.defineProperty(window, 'matchMedia', { value: dark, configurable: true, writable: true })
        })
      })
    })
  })

  test('ignore restricted storage failures on read and write', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => ({ matches: true })),
      configurable: true,
      writable: true,
    })
    vi.resetModules()
    return import('./theme').then((fresh) => {
      expect(fresh.getStoredTheme()).toBe('dark')
      expect(fresh.getStoredSidebarCollapsed()).toBe(false)
      expect(fresh.applyStoredTheme()).toBe('dark')
    })
  })
})

describe('theme hooks', () => {
  test('useTheme stores and toggles the theme', () => {
    const events: Event[] = []
    const listener = (event: Event) => events.push(event)
    window.addEventListener('stemproof-preferences', listener)
    try {
      const { result } = renderHook(() => useTheme())
      expect(result.current.theme).toBe('light')
      expect(window.localStorage.getItem('stemproof-theme')).toBe('light')

      act(() => result.current.setTheme('dark'))
      expect(result.current.theme).toBe('dark')
      expect(document.documentElement.classList.contains('dark')).toBe(true)
      expect(window.localStorage.getItem('stemproof-theme')).toBe('dark')
      expect(events).toHaveLength(2)

      act(() => result.current.toggle())
      expect(result.current.theme).toBe('light')
      expect(document.documentElement.classList.contains('dark')).toBe(false)
      expect(document.documentElement.style.colorScheme).toBe('light')

      act(() => result.current.toggle())
      expect(result.current.theme).toBe('dark')
      expect(document.documentElement.classList.contains('theme-switching')).toBe(false)
      expect(events).toHaveLength(4)
    } finally {
      window.removeEventListener('stemproof-preferences', listener)
    }
  })

  test('useTheme ignores storage write failures', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('dark'))
    expect(result.current.theme).toBe('dark')
  })

  test('useSidebarCollapsed persists changes and ignores failures', () => {
    const { result } = renderHook(() => useSidebarCollapsed())
    expect(result.current.collapsed).toBe(false)
    expect(window.localStorage.getItem('stemproof-sidebar')).toBe('expanded')
    act(() => result.current.setCollapsed(true))
    expect(result.current.collapsed).toBe(true)
    expect(window.localStorage.getItem('stemproof-sidebar')).toBe('collapsed')

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    act(() => result.current.setCollapsed(false))
    expect(result.current.collapsed).toBe(false)
  })
})
