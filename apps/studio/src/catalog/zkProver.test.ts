import { reviewCompliance } from '../../../../packages/privateReview.ts'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { generateProof } from './zkProver'

const read = (path: string) => new Uint8Array(readFileSync('circuits/private-terms/' + path))
const sample = JSON.parse(new TextDecoder().decode(read('plonk/test-input.json')))
const response = (data: Uint8Array) => Promise.resolve(new Response(new Uint8Array(data)))

test('the local prover rejects modified or unavailable assets before evaluating terms', async () => {
  const key = read('plonk/compliance.zkey')
  key[0] = key[0]! ^ 1
  for (const params of [response(key), Promise.resolve(new Response(null, { status: 404 }))]) {
    const events: unknown[] = []
    await generateProof(sample, response(read('compliance.wasm')), params, (e) => events.push(e))
    expect(events).toEqual([{ progress: 10 }, { error: expect.stringContaining('pinned proof files') }])
  }
})

test(
  'only a valid opening produces a completed proof acceptable to the offline verifier',
  { timeout: 100_000 },
  async () => {
    initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
    for (const deal of [{ ...sample, floor: String(BigInt(sample.price) + 1n) }, sample]) {
      const events: unknown[] = []
      await generateProof(
        deal,
        response(read('compliance.wasm')),
        response(read('plonk/compliance.zkey')),
        (event) => {
          events.push(event)
          if ('proof' in event && event.proof) {
            const file = readFileSync('fixtures/orbit/compliance/winter.stpf')
            file.set(event.proof)
            events.push(JSON.parse(reviewCompliance(file, sample.brief)).reason)
          }
        },
      )
      expect(events.slice(0, 2)).toEqual([{ progress: 10 }, { progress: 40 }])
      if (deal === sample) expect(events.at(-1)).toBe('ZK_PROOF_MATCH')
      else expect(events.at(-1)).toEqual({ error: expect.stringContaining('signed terms') })
    }
  },
)
