import { useState } from 'react'
import { ExportPair } from './Evidence'
type Credit = { credit: string; validFrom: string; validUntil: string; useCode: number; edits: number }
export type Production = {
  edition: string
  campaign: string | null
  network: string | null
  master: string | null
  backup: string
  credits: Credit[]
  checks: string[]
  approval?: string
  transaction: string | null
  source: string
  producer?: { ledger: number | null; payments: { wallet: string; stroops: string }[]; agreements: string[] }
}
function date(value: string) {
  const ms = Number(value) * 1000
  return Number.isFinite(ms) && Math.abs(ms) <= 8640000000000000 ? new Date(ms).toISOString() : 'Unknown'
}
const publicText = (s: string) => s.replace(/G[A-Z2-7]{55}/gi, '[wallet omitted]')
export function summaryModel(data: Production, privateCopy: boolean, includeTx: boolean) {
  const producer = privateCopy ? data.producer : undefined
  const checklist = [
    'Master WAV · ' + (data.master ?? 'Request the original from the producer'),
    'Private evidence backup · ' + data.backup,
    'Obtain brief.json independently from the client. Confirm the campaign and recipient.',
    'Obtain policy.json and validators.toml from the trust administrator. Confirm producer-supplied settings separately.',
    ...(data.approval ? ['Keep the signed decision JSON, reviewed WAV and independent service keys.'] : []),
  ]
  return {
    audience: producer ? 'Producer' : 'Client',
    edition: data.edition,
    network: data.network ?? 'Unknown',
    source: data.source,
    campaign: data.campaign ?? 'Unknown',
    approval: data.approval ?? 'Unknown',
    credits: data.credits.length
      ? data.credits.map((c) => ({
          credit: publicText(c.credit),
          fromUTC: date(c.validFrom),
          untilUTC: date(c.validUntil),
          useCode: c.useCode,
          permittedEdits:
            ['Trim', 'Offset', 'Gain', 'Mute', 'Recut', 'Repeat or layer', 'Pan']
              .filter((_, i) => (c.edits & [4, 8, 16, 32, 64, 256, 512][i]!) !== 0)
              .join(', ') || 'None listed',
          editFlags: c.edits,
        }))
      : 'Unavailable',
    checks: data.checks,
    checklist,
    ...(producer || includeTx ? { transaction: data.transaction ?? 'Unavailable' } : {}),
    ...(producer
      ? {
          ledger: producer.ledger ?? 'Unknown',
          payments: producer.payments.map((p) => ({ wallet: p.wallet, stroops: p.stroops })),
          agreements: producer.agreements.length ? producer.agreements : 'Unavailable or withheld',
        }
      : {}),
  }
}
export function ProductionSummary({ data }: { data: Production }) {
  const [producer, choose] = useState(false)
  const [tx, include] = useState(false)
  const model = summaryModel(data, producer, tx)
  const lines = Object.entries(model).flatMap(([k, value]) =>
    Array.isArray(value)
      ? value.map(
          (x) =>
            k +
            ' / ' +
            (typeof x === 'string'
              ? x
              : Object.entries(x)
                  .map(([label, v]) => label + ' ' + v)
                  .join(' · ')),
        )
      : [k + ' / ' + value],
  )
  const id =
    'summary-' + model.edition.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) + '-' + model.audience.toLowerCase()
  return (
    <details
      className="sp-evidence"
      style={{ minWidth: 0, overflowWrap: 'anywhere' }}
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          choose(false)
          include(false)
        }
      }}
    >
      <summary>Production summary and offline checklist</summary>
      {data.producer && (
        <label>
          Audience
          <select
            className="sp-input"
            value={model.audience}
            onChange={(e) => {
              choose(e.target.value === 'Producer')
              include(false)
            }}
          >
            <option>Client</option>
            <option>Producer</option>
          </select>
        </label>
      )}
      {!producer && (
        <label>
          <input type="checkbox" checked={tx} onChange={(e) => include(e.target.checked)} /> Include Stellar
          transaction. Public details can reveal payouts.
        </label>
      )}
      <div className="sp-summary-values" style={{ maxHeight: '19rem', overflow: 'auto' }} tabIndex={0}>
        {lines.map((line, i) => (
          <p className="sp-field-hint" key={i}>
            <strong>{line.split(' / ')[0]}</strong> {line.slice(line.indexOf(' / ') + 3)}
          </p>
        ))}
      </div>
      <ExportPair
        key={JSON.stringify(model)}
        name={id}
        title={'StemProof / ' + model.audience + ' copy'}
        value={model}
        lines={lines}
      />
    </details>
  )
}
