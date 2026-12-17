import { projectScope } from '@stemproof/ui'

export function isWebOrigin(): boolean {
  if (typeof location === 'undefined') return false
  if (location.protocol === 'https:') return true
  return (
    location.protocol === 'http:' &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  )
}

export function isLiveSite(): boolean {
  return Boolean(import.meta.env.STEMPROOF_SITE) && isWebOrigin()
}

export const joinHash = /^#join\/[a-f0-9]{64}$/
export function loginPath() {
  return joinHash.test(location.hash) || projectScope() ? 'login?resume=join' : 'login'
}

export function rememberDestination() {
  const scope = projectScope()
  const hash = joinHash.test(location.hash) ? location.hash : '#team'
  if (!scope && hash === '#team') return
  const search = scope && hash === '#team' ? new URLSearchParams({ ...scope }).toString() : ''
  try {
    sessionStorage.setItem('sp-join', JSON.stringify({ hash, search, until: Date.now() + 600000 }))
  } catch {
    /* Reopen the original invitation if tab storage is disabled. */
  }
}
