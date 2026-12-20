import type { Dashboard } from '../catalog/api'
type Sales = Dashboard['sales']
export function payouts(rows: Sales, recording: string, from: string, to: string) {
  const sales = rows.filter((s) => {
    const day = new Date(s.createdAt).toISOString().slice(0, 10)
    return (!recording || s.stemId === recording) && (!from || day >= from) && (!to || day <= to)
  })
  const periods = new Map<string, { month: string; name: string; amount: bigint; count: number }>()
  let total = 0n
  for (const s of sales) {
    const month = new Date(s.createdAt).toISOString().slice(0, 7)
    const key = month + '/' + s.stemId
    const entry = periods.get(key) ?? { month, name: s.stemTitle, amount: 0n, count: 0 }
    entry.amount += BigInt(s.priceStroops)
    entry.count++
    periods.set(key, entry)
    total += BigInt(s.priceStroops)
  }
  return {
    sales,
    total,
    transactions: new Set(sales.map((s) => s.txHash)).size,
    trend: [...periods].sort(([a], [b]) => a.localeCompare(b)),
  }
}
export function payoutCsv(rows: Sales) {
  const cell = (value: unknown) => {
    const text = String(value)
    return '"' + (/^([\t\r\n]|\s*[=+@-])/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
  }
  return [
    ['Recording', 'Recording ID', 'Recorded UTC', 'Ledger', 'Transaction', 'Order', 'Network', 'Stroops'],
    ...rows.map((s) => [
      s.stemTitle,
      s.stemId,
      new Date(s.createdAt).toISOString(),
      s.ledger,
      s.txHash,
      s.orderId,
      'Stellar Testnet',
      s.priceStroops,
    ]),
  ]
    .map((row) => row.map(cell).join(','))
    .join('\r\n')
}
