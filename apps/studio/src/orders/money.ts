import { TESTNET_USDC } from '@stemproof/stellar'

const ONE_UNIT = 10_000_000n
const MAX_UNITS = (1n << 64n) - 1n

export type AssetSymbol = 'XLM' | 'USDC'

export function assetSymbolFor(input?: { asset?: string | null | undefined; nativeSac?: string | null | undefined }): AssetSymbol {
  if (input?.asset && input.asset === TESTNET_USDC.contractId) return 'USDC'
  return 'XLM'
}

function checked(value: bigint | string, symbol: AssetSymbol = 'XLM'): bigint {
  if (typeof value === 'string' && !/^(0|[1-9][0-9]{0,19})$/.test(value)) {
    throw new Error(symbol === 'USDC' ? 'Expected an unsigned integer in USDC base units.' : 'Expected an unsigned integer in stroops.')
  }
  const amount = BigInt(value)
  if (amount < 0n || amount > MAX_UNITS) throw new Error(`Amount exceeds the supported ${symbol} range.`)
  return amount
}

export function parseAssetAmount(value: string, symbol: AssetSymbol = 'XLM'): bigint {
  const match = /^(0|[1-9][0-9]{0,12})(?:\.([0-9]{1,7}))?$/.exec(value)
  if (!match) throw new Error(`Enter ${symbol} with up to seven decimal places.`)
  return checked(BigInt(match[1]!) * ONE_UNIT + BigInt((match[2] ?? '').padEnd(7, '0')), symbol)
}

export function formatAssetAmount(units: bigint | string, symbol: AssetSymbol = 'XLM'): string {
  const n = checked(units, symbol)
  const fraction = (n % ONE_UNIT).toString().padStart(7, '0').replace(/0+$/, '')
  return (n / ONE_UNIT).toString() + (fraction ? '.' + fraction : '')
}

export function formatAssetWithSymbol(units: bigint | string, symbol: AssetSymbol = 'XLM'): string {
  return `${formatAssetAmount(units, symbol)} ${symbol}`
}

export function parseXlm(value: string): bigint {
  return parseAssetAmount(value, 'XLM')
}

export function formatXlm(stroops: bigint | string): string {
  return formatAssetAmount(stroops, 'XLM')
}

export function totalStroops(values: readonly (bigint | string)[]): bigint {
  return values.reduce<bigint>((sum, n) => checked(sum + checked(n)), 0n)
}
