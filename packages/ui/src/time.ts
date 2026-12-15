export function formatUtcSeconds(input: string | number | bigint | null | undefined): string {
  if (input === null || input === undefined || input === '') return 'Unavailable'
  const raw = typeof input === 'bigint' ? input.toString() : String(input)
  if (!/^\d+$/.test(raw)) return 'Unavailable'
  const ms = Number(raw) * 1000
  if (!Number.isFinite(ms) || ms > 8.64e15) return raw + ' Unix seconds'
  const d = new Date(ms)
  if (Number.isNaN(d.valueOf())) return raw + ' Unix seconds'
  return d.toISOString().replace('T', ' ').replace('.000Z', ' UTC')
}

export function formatUtcDate(input: string | number | bigint | null | undefined): string {
  const full = formatUtcSeconds(input)
  return full.endsWith(' UTC') ? full.slice(0, 10) : full
}

/** Convert canonical Unix seconds string to `YYYY-MM-DDTHH:MM:SS` for `<input type="datetime-local">` interpreted as UTC. */
export function unixSecondsToUtcInput(unixSeconds: string | number | undefined): string {
  if (unixSeconds === undefined || unixSeconds === '') return ''
  const n = Number(unixSeconds)
  if (!Number.isFinite(n) || n < 0) return ''
  const ms = n * 1000
  if (ms > 8.64e15) return ''
  const d = new Date(ms)
  if (Number.isNaN(d.valueOf())) return ''
  return d.toISOString().slice(0, 19)
}

/** Convert `<input type="datetime-local">` value (`YYYY-MM-DDTHH:MM[:SS]`) in UTC to canonical Unix seconds string. */
export function utcInputToUnixSeconds(value: string): string {
  if (!value) return ''
  const trimmed = value.trim()
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? trimmed + ':00Z' : trimmed + 'Z'
  const ms = Date.parse(normalized)
  if (!Number.isFinite(ms) || ms < 0) return ''
  return String(Math.floor(ms / 1000))
}

export function formatCountdown(targetUnixSeconds: string | number, nowUnixSeconds: number): {
  expired: boolean
  label: string
} {
  const target = Number(targetUnixSeconds)
  if (!Number.isFinite(target)) return { expired: false, label: 'Unknown deadline' }
  const diff = target - nowUnixSeconds
  if (diff <= 0) return { expired: true, label: 'Expired' }
  const days = Math.floor(diff / 86400)
  const hours = Math.floor((diff % 86400) / 3600)
  const mins = Math.floor((diff % 3600) / 60)
  const secs = diff % 60
  if (days > 0) return { expired: false, label: `${days}d ${hours}h remaining` }
  if (hours > 0) return { expired: false, label: `${hours}h ${mins}m remaining` }
  if (mins > 0) return { expired: false, label: `${mins}m ${secs}s remaining` }
  return { expired: false, label: `${secs}s remaining` }
}
