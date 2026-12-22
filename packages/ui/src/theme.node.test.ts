import { expect, test } from 'vitest'
import {
  applyStoredTheme,
  getStoredSidebarCollapsed,
  getStoredTheme,
  restorePreferences,
} from './theme'

test('theme helpers fall back without a browser window', () => {
  expect(getStoredTheme()).toBe('light')
  expect(getStoredSidebarCollapsed()).toBe(false)
  expect(applyStoredTheme()).toBe('light')
  restorePreferences('dark', true)
  expect(getStoredTheme()).toBe('dark')
  expect(getStoredSidebarCollapsed()).toBe(true)
  expect(applyStoredTheme()).toBe('dark')
})
