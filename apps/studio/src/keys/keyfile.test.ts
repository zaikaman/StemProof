import { expect, test } from 'vitest'
import { hex, unhex } from './keyfile'

test('converts between bytes and lowercase hex', () => {
  expect(hex(new Uint8Array([0, 10, 255]))).toBe('000aff')
  expect(hex(new Uint8Array([1, 2]).buffer)).toBe('0102')
  expect(Array.from(unhex('000aff'))).toEqual([0, 10, 255])
  expect(() => unhex('')).toThrow(/Invalid hexadecimal/)
  expect(() => unhex('0g')).toThrow(/Invalid hexadecimal/)
  expect(() => unhex('abc')).toThrow(/Invalid hexadecimal/)
})
