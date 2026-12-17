export interface ExpiryReminder {
  slot: number
  end: number
  days: number
}
export function reminder(ends: number[], now: number): ExpiryReminder | undefined {
  if (ends.length !== 3 || !ends.every(Number.isSafeInteger)) return
  const end = Math.min(...ends)
  const days = [0, 1, 7, 30].find((d) => end - now <= d * 86400)
  if (days !== undefined) return { slot: ends.indexOf(end), end, days }
}
