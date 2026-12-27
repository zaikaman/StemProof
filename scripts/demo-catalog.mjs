import { hash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { renderPreview } from '../apps/workspace-service/src/renderPreview.ts'

// A read-only snapshot of signed rehearsal grants. No authorization, orders,
// originals, wallet actions or forwarding to the connected service.
export function localCatalog(catalog) {
  const previews = new Map(catalog.map(row => ['/api/v3/stems/' + row.listing.id + '/preview', row]))
  const listings = catalog.map(row => row.listing)
  return (path, query) => {
    if (path === '/api/v3/stems') {
      const filter = Object.fromEntries(new URLSearchParams(query))
      const flags = Number(filter.flags ?? 0)
      const needle = filter.q?.toLowerCase()
      const rows = listings.filter(row =>
        (!filter.genre || row.genre === filter.genre) &&
        (!filter.asset || (row.grant.asset === filter.asset || (filter.asset === 'XLM' && (!row.grant.asset || row.grant.asset === row.grant.nativeSac)) || (filter.asset === 'USDC' && Boolean(row.grant.asset && row.grant.asset !== row.grant.nativeSac)))) &&
        (!filter.key || row.musicalKey === filter.key) &&
        (!filter.payee || row.grant.payee === filter.payee) &&
        (!filter.bpmMin || row.bpm >= Number(filter.bpmMin)) &&
        (!filter.bpmMax || (row.bpm != null && row.bpm <= Number(filter.bpmMax))) &&
        (!filter.priceMax || BigInt(row.grant.minPrice) <= Number(filter.priceMax)) &&
        (row.grant.allowedFlags & flags) === flags &&
        (!needle || [row.title, row.artistName, row.genre, ...row.tags].some(s => s.toLowerCase().includes(needle)))
      )
      return { data: Buffer.from(JSON.stringify(rows)), type: 'application/json' }
    }
    const row = previews.get(path)
    if (!row) return
    const bytes = readFileSync(new URL('../fixtures/' + row.audio, import.meta.url))
    if (hash('sha256', bytes) !== row.checksum) throw Error('Recording mismatch: ' + row.audio)
    return { data: renderPreview(bytes, { ...row.listing, offset: row.offset }), type: 'audio/wav' }
  }
}
