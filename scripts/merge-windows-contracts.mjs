import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { artifactPaths } from './candidate.mjs'

export function mergeWindowsContracts(qualityDir = 'dist/quality', contractsDir = 'target/partials/windows-contracts-partial') {
  const manifestPath = join(qualityDir, 'build-manifest.json')
  const winPartialPath = join(qualityDir, 'windows-partial.json')
  const contractsPartialPath = join(contractsDir, 'windows-contracts-partial.json')
  for (const p of [manifestPath, winPartialPath, contractsPartialPath]) {
    if (!existsSync(p)) throw Error('Missing Windows contracts merge input: ' + p)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const winPartial = JSON.parse(readFileSync(winPartialPath, 'utf8'))
  const contracts = JSON.parse(readFileSync(contractsPartialPath, 'utf8'))
  const contractPaths = artifactPaths.filter(p => p.endsWith('checkout.wasm'))

  if (contracts.status !== 'passed' || contracts.dirty !== false ||
      contracts.commit !== manifest.source?.commit ||
      contracts.autocrlf !== manifest.source?.autocrlf) {
    throw Error('Windows contracts partial commit, cleanliness, or autocrlf mismatch')
  }
  const byPath = new Map()
  for (const item of manifest.artifacts ?? []) {
    if (byPath.has(item.path)) throw Error('Duplicate artifact in build manifest: ' + item.path)
    byPath.set(item.path, item)
  }
  for (const item of contracts.artifacts ?? []) {
    if (!contractPaths.includes(item.path) || byPath.has(item.path)) {
      throw Error('Unexpected or duplicate Windows contract artifact: ' + item?.path)
    }
    byPath.set(item.path, item)
  }
  manifest.artifacts = artifactPaths.map(p => {
    const entry = byPath.get(p)
    if (!entry) throw Error('Missing artifact after merging Windows contracts: ' + p)
    return entry
  })
  const integrityRow = winPartial.checks?.find(c => c.name === 'Build integrity')
  if (integrityRow && integrityRow.status === 'passed') {
    integrityRow.summary = (artifactPaths.length - 2) + ' artifacts and two lockfiles hashed with SHA-256, download checksums matched'
    writeFileSync(winPartialPath, JSON.stringify(winPartial, null, 2) + '\n')
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`Merged ${contractPaths.length} Windows contract artifacts into build-manifest.json (${manifest.artifacts.length} total).`)
  return manifest
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) mergeWindowsContracts()
