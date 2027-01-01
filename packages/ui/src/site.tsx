export function Mark() {
  return (
    <svg viewBox="0 0 44 40" width="44" height="40" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="3.5">
      <g transform="rotate(-32 22 20)">
        {[11, 20, 29].map((y) => (
          <ellipse key={y} cx="22" cy={y} rx="16" ry="6.1" />
        ))}
      </g>
    </svg>
  )
}

// Directory indexes need explicit filenames when opening the built site from disk.
const index = typeof location !== 'undefined' && location.protocol === 'file:' ? 'index.html' : ''
export const studioHref = './studio/' + index
export const homeHref = '../' + index

export function rootHref(hash: string): string {
  const normalized = hash.startsWith('#') ? hash : '#' + hash
  return typeof document !== 'undefined' && document.querySelector('meta[name="stemproof-root"]')
    ? homeHref + normalized
    : normalized
}
