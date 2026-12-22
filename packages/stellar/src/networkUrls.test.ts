import { describe, expect, test } from 'vitest'

import { testnetAccountUrl, testnetContractUrl, testnetTxUrl } from './network.ts'

describe('explorer URLs', () => {
  test('trim and encode transaction, account and contract references', () => {
    expect(testnetTxUrl(' abc ')).toBe('https://stellar.expert/explorer/testnet/tx/abc')
    expect(testnetAccountUrl(' GABC ')).toBe('https://stellar.expert/explorer/testnet/account/GABC')
    expect(testnetContractUrl(' CABC ')).toBe('https://lab.stellar.org/r/testnet/contract/CABC')
  })
})
