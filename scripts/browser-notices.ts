import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

// Include lazy chunks and inline worker dependencies. Never publish local paths.
export function browserNotices(target: string, directory: string) {
  const packages = new Map<string, string>()
  const plugin = (worker = false): Plugin => ({
    name: 'stemproof-browser-notices',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const module of chunk.moduleIds) {
          const id = module.replaceAll('\\', '/').replace(/^\0/, '')
          const start = id.lastIndexOf('/node_modules/')
          if (start === -1) continue
          const match = /^(?:@[^/]+\/)?[^/]+/.exec(id.slice(start + '/node_modules/'.length))
          if (!match) throw Error('Cannot identify package for ' + id)
          const root = id.slice(0, start) + '/node_modules/' + match[0]
          if (packages.has(root)) continue
          const meta = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
          if (!meta.name || !meta.version) throw Error('Missing package metadata for ' + id)
          packages.set(root, 'npm/' + meta.name + '@' + meta.version)
        }
      }
      if (!worker) {
        if (!packages.size) throw Error('Empty browser inventory for ' + target)
        mkdirSync(directory, { recursive: true })
        const list = [...new Set(packages.values())].sort()
        // Both the proof worker and the client-side commitment check ship on the site.
        if (target === 'site') {
          for (const name of ['snarkjs', 'poseidon-lite']) {
            if (!list.some(id => id.startsWith('npm/' + name + '@')))
              throw Error('Missing proof dependency in browser inventory: ' + name)
          }
        }
        writeFileSync(resolve(directory, target + '.json'), JSON.stringify(list, null, 2) + '\n')
      }
    },
  })
  return { main: plugin(), workers: () => [plugin(true)] }
}
