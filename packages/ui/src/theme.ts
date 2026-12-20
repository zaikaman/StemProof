import { useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'stemproof-theme'
const SIDEBAR_KEY = 'stemproof-sidebar'

let rememberedTheme: Theme | undefined
let rememberedCollapsed: boolean | undefined

export function restorePreferences(theme: Theme, collapsed: boolean) {
  rememberedTheme = theme
  rememberedCollapsed = collapsed
  applyStoredTheme()
}

export function getStoredTheme(): Theme {
  if (rememberedTheme) return rememberedTheme
  if (typeof window === 'undefined') return 'light'
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    // Restricted storage contexts (such as isolated file:// profiles) fall back to media preference.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyStoredTheme(): Theme {
  const theme = getStoredTheme()
  rememberedTheme = theme
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.style.colorScheme = theme
  }
  return theme
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(getStoredTheme)

  useEffect(() => {
    rememberedTheme = theme
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.style.colorScheme = theme
    try {
      window.localStorage.setItem(STORAGE_KEY, theme)
      window.dispatchEvent(new Event('stemproof-preferences'))
    } catch {
      // Ignore storage write failures.
    }
  }, [theme])

  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    if (typeof document !== 'undefined') {
      const root = document.documentElement
      root.classList.add('theme-switching')
      root.classList.toggle('dark', next === 'dark')
      root.style.colorScheme = next
      void root.offsetHeight
      root.classList.remove('theme-switching')
    }
    setTheme(next)
  }

  return { theme, setTheme, toggle }
}

export function getStoredSidebarCollapsed(): boolean {
  if (rememberedCollapsed !== undefined) return rememberedCollapsed
  if (typeof window === 'undefined') return false
  try {
    const saved = window.localStorage.getItem(SIDEBAR_KEY)
    if (saved === 'collapsed') return true
    if (saved === 'expanded') return false
  } catch {
    // Ignore storage read failures.
  }
  return false
}

export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState<boolean>(getStoredSidebarCollapsed)

  useEffect(() => {
    rememberedCollapsed = collapsed
    try {
      window.localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded')
    } catch {
      // Ignore storage write failures.
    }
  }, [collapsed])

  return { collapsed, setCollapsed }
}
