import { preview } from 'vite'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const [mode, port] = process.argv.slice(2)
const root = resolve('dist/product/studio')
const server = await preview({
  root: resolve('dist/product'),
  configFile: false,
  envDir: false,
  build: { outDir: root },
  preview: { host: '127.0.0.1', strictPort: true, port: Number(port), open: mode === 'open' && '/#examples' },
})
server.printUrls()
if (mode === 'check') {
  try {
    for (const path of [
      'index.html',
      'examples/audio/drums.wav',
      'examples/masters/a.wav',
      'examples/masters/b.wav',
      'examples/trust/policy.json',
      'examples/trust/validators.toml',
      'downloads/verifier.html',
      'downloads/studio-offline.html',
    ]) {
      const response = await fetch('http://127.0.0.1:' + port + '/' + path)
      assert.equal(response.status, 200)
      const data = Buffer.from(await response.arrayBuffer())
      assert.ok(data.equals(await readFile(resolve(root, path))), path)
      console.log(path, data.length)
    }
  } finally {
    await server.close()
  }
}
