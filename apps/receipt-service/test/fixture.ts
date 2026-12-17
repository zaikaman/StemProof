import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { Store } from '../src/store.ts'
import { LEGACY_TESTNET as TESTNET } from '../src/config.ts'

const read = (name: string) => readFileSync(new URL('../../../fixtures/receipts/a/' + name, import.meta.url), 'utf8')
const { hash, fee, status, ...record } = JSON.parse(read('capture.json'))
export const observed = { ...record, txHash: hash, feeStroops: fee }
export const bundle = read('proof.json')
export const profile = { ...TESTNET, exnode: '/unused' }
export const id = profile.profile
export const tx = observed.txHash as string
export const day = 86_400_000

const cleanup: (() => void)[] = []
afterEach(() => { while (cleanup.length) cleanup.pop()!() })
export function database() {
  const directory = mkdtempSync(join(tmpdir(), 'jobs-'))
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
  function open() {
    const store = new Store(directory)
    cleanup.push(() => store.close())
    return store
  }
  return { store: open(), open, directory }
}
