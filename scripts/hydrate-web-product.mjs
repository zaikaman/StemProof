import { exampleSource } from './example-source.ts'
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

function placeFile(src, dest) {
  mkdirSync(dirname(dest), { recursive: true })
  rmSync(dest, { force: true })
  try {
    linkSync(src, dest)
  } catch {
    copyFileSync(src, dest)
  }
}

const stage = resolve('dist/product')
const offline = join(stage, 'offline')
const studio = join(stage, 'studio')
const downloads = join(studio, 'downloads')
const cliName = process.platform === 'win32' ? 'stemproof.exe' : 'stemproof'

mkdirSync(offline, { recursive: true })
mkdirSync(downloads, { recursive: true })

for (const name of [cliName, 'SHA256SUMS', 'studio-offline.html', 'verifier.html']) {
  const src = resolve('dist', name)
  if (!existsSync(src)) throw Error(`Missing canonical build artifact: ${src}`)
  placeFile(src, join(offline, name))
  placeFile(src, join(downloads, name))
}

const verifierDist = resolve('apps/verifier/dist')
if (!existsSync(verifierDist)) throw Error(`Missing built studio site: ${verifierDist}`)
for (const entry of ['_headers', 'downloads/EXAMPLE-SHA256SUMS']) {
  if (!existsSync(join(studio, entry))) throw Error(`Missing metadata artifact: dist/product/studio/${entry}`)
}
cpSync(verifierDist, studio, { recursive: true, force: true })

const examples = JSON.parse(readFileSync('scripts/example-files.json', 'utf8'))
for (const rel of examples) {
  // A later build verifies that every source fixture is an independent file.
  const example = join(studio, 'examples', rel)
  mkdirSync(dirname(example), { recursive: true })
  rmSync(example, { force: true })
  copyFileSync(resolve('fixtures', exampleSource(rel)), example)
}
console.log(`Hydrated dist/product from canonical artifacts (${examples.length} examples).`)
