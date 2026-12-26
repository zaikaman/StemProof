import type { Dashboard } from '../catalog/api'
import { assetSymbolFor } from '../catalog/rules'
import type { AssetSymbol } from '../orders/money'

type Sales = Dashboard['sales']
export function payouts(rows: Sales, recording: string, from: string, to: string, asset?: '' | AssetSymbol) {
  const sales = rows.filter((s) => {
    const day = new Date(s.createdAt).toISOString().slice(0, 10)
    const symbol = assetSymbolFor({ asset: s.asset })
    return (!recording || s.stemId === recording) && (!from || day >= from) && (!to || day <= to) && (!asset || symbol === asset)
  })
  const periods = new Map<string, { month: string; name: string; asset: AssetSymbol; amount: bigint; count: number }>()
  const totalsByAsset: Record<AssetSymbol, bigint> = { XLM: 0n, USDC: 0n }
  for (const s of sales) {
    const symbol = assetSymbolFor({ asset: s.asset })
    const month = new Date(s.createdAt).toISOString().slice(0, 7)
    const key = `${month}/${symbol}/${s.stemId}`
    const entry = periods.get(key) ?? { month, name: s.stemTitle, asset: symbol, amount: 0n, count: 0 }
    entry.amount += BigInt(s.priceStroops)
    entry.count++
    periods.set(key, entry)
    totalsByAsset[symbol] += BigInt(s.priceStroops)
  }
  return {
    sales,
    total: totalsByAsset.XLM,
    totalsByAsset,
    transactions: new Set(sales.map((s) => s.txHash)).size,
    trend: [...periods].sort(([a], [b]) => a.localeCompare(b)),
  }
}
export function payoutCsv(rows: Sales, assetFilter?: AssetSymbol) {
  const filtered = assetFilter ? rows.filter((s) => assetSymbolFor({ asset: s.asset }) === assetFilter) : rows
  const cell = (value: unknown) => {
    const text = String(value)
    return '"' + (/^([\t\r\n]|\s*[=+@-])/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
  }
  return [
    ['Recording', 'Recording ID', 'Recorded UTC', 'Ledger', 'Transaction', 'Order', 'Network', 'Asset', 'Smallest units', 'Treasury routing ID'],
    ...filtered.map((s) => [
      s.stemTitle,
      s.stemId,
      new Date(s.createdAt).toISOString(),
      s.ledger,
      s.txHash,
      s.orderId,
      'Stellar Testnet',
      assetSymbolFor({ asset: s.asset }),
      s.priceStroops,
      s.payeeMuxId ?? '',
    ]),
  ]
    .map((row) => row.map(cell).join(','))
    .join('\r\n')
}
