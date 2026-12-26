import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { groth16, wtns } from 'snarkjs'
import { inputs, witness, prove } from '../prove.ts'

const file = (name: string) => new Uint8Array(readFileSync(new URL('../' + name, import.meta.url)))
const sample = JSON.parse(new TextDecoder().decode(file('tests/input.json')))
const wasm = file('compliance.wasm')

test('opening and private terms satisfy the pinned circuit', async () => {
  const { proof, publicSignals } = await groth16.fullProve(
    await inputs(sample),
    wasm,
    file('compliance.zkey'),
    undefined,
    {},
    { singleThread: true },
  )
  assert.ok(await groth16.verify(JSON.parse(new TextDecoder().decode(file('vk.json'))), publicSignals, proof))
  assert.equal((await prove(sample, wasm, file('compliance.zkey'))).length, 708)
  await (globalThis as any).curve_bn128?.terminate()
})

for (const key of [
  'price',
  'floor',
  'granted',
  'campaign',
  'recipient',
  'useTime',
  'salt',
  'blind',
  'brief',
  'cx',
]) {
  test('rejects changed ' + key, async () => {
    const input = await inputs(sample)
    input[key] = String(BigInt(input[key]) + 1n)
    await assert.rejects(wtns.calculate(input, wasm, { type: 'mem' }))
  })
}
for (const change of [
  { floor: '90000000' },
  { granted: 128 },
  { useTime: '2000000000' },
  { useTime: '1' },
  { price: '0' },
]) {
  test('rejects forbidden terms even with fresh commitments ' + JSON.stringify(change), async () => {
    const input = { ...(await inputs(sample)), ...witness({ ...sample, ...change }, true) }
    await assert.rejects(wtns.calculate(input, wasm, { type: 'mem' }))
  })
}
