import { expect, test } from 'vitest'
import { Address, xdr } from '@stellar/stellar-sdk/base'
import { checkoutLayout } from './reconstruct.ts'
import { TESTNET_USDC } from './assets.ts'

test('checkout layouts bind the operation name, item vector, optional keys and payload positions', () => {
  const none = xdr.ScVal.scvVoid()
  const keys = xdr.ScVal.scvVec([])
  const items = xdr.ScVal.scvVec([none])
  const classic = [none, none, items]
  const unified = [none, none, new Address(TESTNET_USDC.contractId).toScVal(), xdr.ScVal.scvU32(0), items, keys, none, none]
  expect(checkoutLayout('checkout', classic).items).toEqual([none])
  expect(checkoutLayout('checkout_v4', [...classic, keys]).items).toEqual([none])
  expect(checkoutLayout('checkout_v4', unified).asset).toBe(TESTNET_USDC.contractId)
  expect(() => checkoutLayout('checkout', unified)).toThrow()
  expect(() => checkoutLayout('checkout_v4', classic)).toThrow()
  expect(() => checkoutLayout('checkout_v4', [...classic, items])).toThrow()
})
