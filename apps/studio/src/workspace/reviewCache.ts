let prefix = ''
export function selectReviewCache(scope: string) {
  prefix = scope
}
export function reviewKey(key: string) {
  return prefix + 'stemproof-review-' + key
}
export function reviewData(scope: string) {
  const start = scope + 'stemproof-review-'
  return Object.keys(localStorage).sort().flatMap(key => {
    const name = key.slice(start.length)
    if (!key.startsWith(start) || !/^read-[\da-f-]{36}$/.test(name)) return []
    return [[name, localStorage.getItem(key)!] as const]
  })
}
export function saveReview(key: string, value: string) {
  localStorage.setItem(reviewKey(key), value)
  window.dispatchEvent(new Event('stemproof-preferences'))
}
