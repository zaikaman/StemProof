import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync, strictJson, standingGrantDigest, verifyStandingGrant, checkRecipe, validatePolicy } from '@stemproof/generated/stemproof.js'

initSync({module:readFileSync('generated/stemproof_bg.wasm')})
test('reject duplicate keys, depth overflow and unsafe numeric values before JS parsing', () => {
  expect(strictJson(Buffer.from('{"a":1}'))).toBe('{"a":1}')
  for (const input of ['{"x":{"a":1,"\\u0061":2}}','['.repeat(17)+']'.repeat(17),'9007199254740993','1.0'])
    expect(() => strictJson(Buffer.from(input))).toThrow()
})

test('isolated standing grant and fixed arrangement use canonical Rust rules', () => {
  const {purchase,privateTerms} = JSON.parse(readFileSync('fixtures/vectors/signing.json','utf8'))[1].manifest
  const {items,networkId,checkout,nativeSac}=purchase
  const {grantSignature,price: _price,grantedFlags: _grantedFlags,terms: _terms,...item}=items[0]
  const input=Buffer.from(JSON.stringify({networkId,checkout,nativeSac,...item}))
  const vector=JSON.parse(readFileSync('fixtures/vectors/signing.json','utf8'))[1].vectors.find((v:{label:string})=>v.label==='standing_grant')
  expect(Buffer.from(standingGrantDigest(input)).toString('hex')).toBe(vector.digest)
  expect(verifyStandingGrant(input,Buffer.from(grantSignature,'hex'))).toBe(true)
  const recipe = Buffer.from(privateTerms[0].initialRecipe,'hex')
  const frames = new Uint32Array([1440000,1440000,1440000])
  checkRecipe(recipe,frames,new Uint32Array([127,127,127]))
  expect(() => checkRecipe(recipe,frames,new Uint32Array(3))).toThrow()
  recipe[1]=1
  checkRecipe(recipe,frames,[127,127,127])
  expect(()=>checkRecipe(recipe,frames,[127,63,127])).toThrow()
})

test('authenticate the supplied validator file before displaying the roster', () => {
  const policy = readFileSync('fixtures/trust/policy.json')
  validatePolicy(policy, readFileSync('fixtures/trust/validators.toml'))
  expect(() => validatePolicy(policy,Buffer.from('invalid'))).toThrow()
})
