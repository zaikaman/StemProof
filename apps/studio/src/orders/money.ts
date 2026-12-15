const ONE_XLM = 10_000_000n
const MAX_STROOPS = (1n << 64n) - 1n

function checked(value: bigint | string): bigint {
  if (typeof value === 'string' && !/^(0|[1-9][0-9]{0,19})$/.test(value)) {
    throw new Error('Expected an unsigned integer in stroops.')
  }
  const amount = BigInt(value)
  if (amount < 0n || amount > MAX_STROOPS) throw new Error('Amount exceeds the supported XLM range.')
  return amount
}

export function parseXlm(value: string): bigint {
  const match = /^(0|[1-9][0-9]{0,12})(?:\.([0-9]{1,7}))?$/.exec(value)
  if (!match) throw new Error('Enter XLM with up to seven decimal places.')
  return checked(BigInt(match[1]!) * ONE_XLM + BigInt((match[2] ?? '').padEnd(7, '0')))
}

export function formatXlm(stroops: bigint | string): string {
  const n = checked(stroops)
  const fraction = (n % ONE_XLM).toString().padStart(7, '0').replace(/0+$/, '')
  return (n / ONE_XLM).toString() + (fraction ? '.' + fraction : '')
}

export function totalStroops(values: readonly (bigint | string)[]): bigint {
  return values.reduce<bigint>((sum, n) => checked(sum + checked(n)), 0n)
}
