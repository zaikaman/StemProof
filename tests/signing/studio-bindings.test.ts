import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync, strictJson, singleQuoteDigest, quoteDigest, checkRecipe, validatePolicy } from '@stemproof/generated/stemproof.js'

initSync({module:readFileSync('generated/stemproof_bg.wasm')})
test('reject duplicate keys, depth overflow and unsafe numeric values before JS parsing', () => {
  expect(strictJson(Buffer.from('{"a":1}'))).toBe('{"a":1}')
  for (const input of ['{"x":{"a":1,"\\u0061":2}}','['.repeat(17)+']'.repeat(17),'9007199254740993','1.0'])
    expect(() => strictJson(Buffer.from(input))).toThrow()
})

test('isolated quote and fixed arrangement use canonical Rust rules', () => {
  const {purchase,privateTerms} = JSON.parse(readFileSync('fixtures/vectors/signing.json','utf8'))[1].manifest
  const {items,...context} = purchase
  const {signature,...item} = items[0]
  expect(singleQuoteDigest(Buffer.from(JSON.stringify({...context,item})))).toEqual(quoteDigest(Buffer.from(JSON.stringify(purchase)),0))
  const recipe = Buffer.from(privateTerms[0].initialRecipe,'hex')
  const frames = new Uint32Array([1440000,1440000,1440000])
  checkRecipe(recipe,frames,new Uint32Array([127,127,127]))
  expect(() => checkRecipe(recipe,frames,new Uint32Array(3))).toThrow()
})

test('authenticate the supplied validator file before displaying the roster', () => {
  const policy = readFileSync('fixtures/trust/policy.json')
  validatePolicy(policy, readFileSync('fixtures/trust/validators.toml'))
  expect(() => validatePolicy(policy,Buffer.from('invalid'))).toThrow()
})
