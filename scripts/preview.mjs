import { preview } from 'vite'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { resolve, relative } from 'node:path'
import assert from 'node:assert/strict'

const [mode, port] = process.argv.slice(2)
const root = resolve('dist/product/studio')
const examples = JSON.parse(await readFile('scripts/example-files.json', 'utf8')).sort()
const downloads = ['EXAMPLE-SHA256SUMS', 'SHA256SUMS', 'stemproof.exe', 'studio-offline.html', 'verifier.html']
for (const [folder, allowed] of [['examples', examples], ['downloads', downloads]]) {
  const files = await readdir(resolve(root, folder), { recursive: true, withFileTypes: true })
  assert.deepEqual(files.filter(item => !item.isDirectory()).map(item => {
    assert(item.isFile())
    return relative(resolve(root, folder), resolve(item.parentPath, item.name)).replaceAll('\\', '/')
  }).sort(), allowed)
}
const server = await preview({
  appType: 'mpa',
  root: resolve('dist/product'),
  configFile: false,
  envDir: false,
  build: { outDir: root },
  preview: { host: '127.0.0.1', strictPort: true, port: Number(port), open: mode === 'open' && '/#examples' },
})
server.printUrls()
if (mode === 'check') {
  try {
    const hashes = await readFile(resolve(root, 'downloads/EXAMPLE-SHA256SUMS'), 'utf8')
    for (const path of [
      'index.html',
      ...examples.map(path => 'examples/' + path),
      ...downloads.map(path => 'downloads/' + path),
    ]) {
      const response = await fetch('http://127.0.0.1:' + port + '/' + path)
      assert.equal(response.status, 200)
      const data = Buffer.from(await response.arrayBuffer())
      assert.ok(data.equals(await readFile(resolve(root, path))), path)
      if (path.startsWith('examples/')) {
        const file = path.slice('examples/'.length)
        assert(data.equals(await readFile(resolve('fixtures', file))))
        const name = file.startsWith('receipts/') ? 'proof-' + file.split('/')[1] + '.json' : file.split('/').pop()
        assert(hashes.split('\n').includes(createHash('sha256').update(data).digest('hex') + '  ' + name))
      }
      console.log(path, data.length)
    }
  } finally {
    await server.close()
  }
}
