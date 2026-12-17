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
