import { expect, test } from 'vitest'
import { formatXlm, parseXlm, totalStroops } from './money'

test('one stroop precision survives values above safe integer range', () => {
  expect(parseXlm('0.0000001')).toBe(1n)
  expect(parseXlm('2')).toBe(20_000_000n)
  expect(formatXlm('20000000')).toBe('2')
  expect(formatXlm(totalStroops(['20000000', 20_000_000n, parseXlm('2.000')]))).toBe('6')
  expect(formatXlm(0n)).toBe('0')
  expect(formatXlm(1000n)).toBe('0.0001')
  const max = 2n ** 64n - 1n
  expect(parseXlm(formatXlm(max))).toBe(max)
  expect(() => totalStroops([max, 1n])).toThrow()
  expect(() => formatXlm('01')).toThrow()
  expect(() => formatXlm(-1n)).toThrow()
})

test.each(['-1', '+1', ' 2', '1.', '1e3', '0.00000001', '', '01'])(
  'rejects invalid XLM %s', input =>
    expect(() => parseXlm(input)).toThrow('Enter XLM with up to seven decimal places.'),
)

test('rejects XLM above the unsigned 64-bit stroop range', () => {
  expect(() => parseXlm('1844674407370.9551616')).toThrow('Amount exceeds the supported XLM range.')
})


test('accepts whole and fractional XLM and rejects malformed stroop strings with exact errors', () => {
  expect(parseXlm('0')).toBe(0n)
  expect(parseXlm('1.5')).toBe(15_000_000n)
  expect(parseXlm('1.0000001')).toBe(10_000_001n)
  expect(formatXlm('10000000')).toBe('1')
  expect(formatXlm(10_000_001n)).toBe('1.0000001')
  expect(formatXlm(1n)).toBe('0.0000001')
  expect(() => formatXlm('01')).toThrow('Expected an unsigned integer in stroops.')
  expect(() => formatXlm('+1')).toThrow('Expected an unsigned integer in stroops.')
  expect(() => formatXlm('1e3')).toThrow('Expected an unsigned integer in stroops.')
  expect(() => formatXlm(' 1')).toThrow('Expected an unsigned integer in stroops.')
  expect(() => formatXlm(-1n)).toThrow('Amount exceeds the supported XLM range.')
  expect(() => formatXlm((1n << 64n).toString())).toThrow('Amount exceeds the supported XLM range.')
  expect(() => formatXlm(1n << 64n)).toThrow('Amount exceeds the supported XLM range.')
  expect(() => totalStroops([1n, 2n ** 64n - 1n])).toThrow('Amount exceeds the supported XLM range.')
})
