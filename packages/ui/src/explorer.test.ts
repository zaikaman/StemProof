import { expect, test } from 'vitest'
import { testnetTxUrl, testnetAccountUrl, testnetContractUrl } from './explorer'

test('builds trimmed testnet explorer links', () => {
  expect(testnetTxUrl(' abc ')).toBe('https://stellar.expert/explorer/testnet/tx/abc')
  expect(testnetAccountUrl(' GABC ')).toBe('https://stellar.expert/explorer/testnet/account/GABC')
  expect(testnetContractUrl(' CABC ')).toBe('https://lab.stellar.org/r/testnet/contract/CABC')
  expect(testnetTxUrl('a/b')).toBe('https://stellar.expert/explorer/testnet/tx/a%2Fb')
})
