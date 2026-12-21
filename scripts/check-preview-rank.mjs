// Compare independently listed project previews, excluding identical recordings.
import { createServer } from 'vite'
import { similarity, processing, revision } from '../apps/studio/src/supervisor/clap.ts'
const base = new URL(process.argv[2])
if (!['localhost', '127.0.0.1'].includes(base.hostname) || base.protocol !== 'http:') throw Error('Loopback only')
const load = async (path) => (await fetch(new URL('/api/v3/' + path, base), { redirect: 'error' })).json()
const data = await load('supervisor/vectors')
if (data.revision !== revision || data.processing !== processing) throw Error('Refresh the catalog vectors first.')
const vectors = new Map(data.rows.map((r) => [r.id, r.embedding]))
const rows = (await load('stems?checkout=1')).filter((r) => r.seeded && vectors.has(r.id))
const vite = await createServer({
  configFile: 'apps/studio/vite.config.ts',
  root: 'apps/studio',
  cacheDir: '../../target/rank-vite',
  envDir: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
try {
  const { scoreTempo, scoreKey } = await vite.ssrLoadModule('/src/catalog/compatibility.ts')
  const families = [
    ['drums', 'kit', 'brush', 'kick', 'snare', 'taiko', 'timpani', 'clap'],
    ['keys', 'rhodes', 'piano', 'organ'],
    ['bass', 'slap', 'sub'],
  ]
  const role = (r) => families.findIndex((tags) => r.tags.some((t) => tags.includes(t.toLowerCase())))
  let baseline = 0,
    combined = 0,
    count = 0
  const misses = []
  for (const anchor of rows) {
    if (role(anchor) < 0) continue
    const others = rows.filter((r) => r.grant.source !== anchor.grant.source)
    const rank = (weight) =>
      others
        .map((r) => ({
          r,
          fit:
            scoreTempo(anchor.bpm, r.bpm).score +
            scoreKey(anchor.musicalKey, r.musicalKey).score +
            weight * similarity(vectors.get(anchor.id), vectors.get(r.id)),
        }))
        .sort((a, b) => b.fit - a.fit || a.r.title.localeCompare(b.r.title))
        .slice(0, 3)
    const hit = (weight) => rank(weight).some(({ r }) => role(r) === role(anchor))
    if (hit(0)) baseline++
    if (hit(100)) combined++
    else misses.push(anchor.title)
    count++
  }
  if (!count) throw Error('No eligible reference previews')
  console.log({ count, baseline, combined, misses })
} finally {
  await vite.close()
}
