import { derive } from './derive.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const dir = 'circuits/private-terms/'
const { manifest, key, vk, wasm } = await derive(dir + 'compliance.zkey')
const pin = (file, bytes) => {
  if (process.argv.includes('--enroll')) writeFileSync(dir + file, bytes, { flag: 'wx' })
  else assert.ok(readFileSync(dir + file).equals(Buffer.from(bytes)), 'Pin mismatch for ' + file)
}
pin('vk.bin', key)
pin('compliance.wasm', wasm)
pin('vk.json', JSON.stringify(vk, null, 2) + '\n')
pin('vk-manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest)
process.exit(0)
