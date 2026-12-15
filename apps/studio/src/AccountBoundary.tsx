import { useEffect, useState, type ReactNode } from 'react'
import { selectPrincipal } from './orders/db'

export function AccountBoundary({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<string | null>(location.protocol === 'https:' ? null : '')
  useEffect(() => {
    if (location.protocol !== 'https:') return
    let active = true,
      checking = false
    async function check() {
      if (checking) return
      checking = true
      let id = ''
      try {
        const response = await fetch('/api/v1/me', {
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
        })
        if (response.ok) {
          const data = await response.json()
          if (/^[a-f0-9-]{36}$/.test(data.id)) id = data.id
        } else if (response.status !== 401 && account !== null) return
      } catch {
        if (account !== null) return
      } finally {
        checking = false
      }
      if (!active) return
      if (account !== null && account !== id) {
        location.reload()
        return
      }
      selectPrincipal(id)
      setAccount(id)
    }
    if (account === null) void check()
    const timer = setInterval(check, 60000)
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
    }
  }, [account])
  return account === null ? <p role="status">Opening your workspace…</p> : children
}
