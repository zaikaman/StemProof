import type { Review } from '../types'
import { agreementHash, isVerified } from './originals'

export const disclaimer =
  'Signatures identify keys that signed these bytes. The payment evidence covers the listed transfers under the selected trust policy. Neither establishes copyright ownership, absence of undisclosed samples, or distributor acceptance.'

export function permissions(flags: number) {
  const allowed = [
    'listening distribution',
    'source handoff',
    'trim',
    'offset',
    'gain',
    'mute',
    'recut',
  ].filter((_, bit) => (flags & (1 << bit)) !== 0)
  return (
    (allowed.join(', ') || 'None') +
    (flags & 128 ? ' (human review required)' : '') +
    (flags > 255 ? ' (invalid reserved flags)' : '')
  )
}

function utc(seconds: string | null) {
  if (seconds === null) return null
  const d = new Date(Number(seconds) * 1000)
  return Number.isFinite(d.getTime()) ? d.toISOString() : seconds + ' UTC seconds'
}

export type Field = readonly [label: string, value: unknown]
export interface Section {
  title: string
  fields: Field[]
}

// Snapshot *before* hashing. A change in the running session cannot mix two editions.
export async function snapshot(source: Review, inputSummary?: string) {
  const { report, manifest } = structuredClone(source)
  const { context: c, overall, findings } = report
  const generated = new Date().toISOString()
  const settlement = findings.filter((f) => f.check === 'settlement')
  const certified =
    settlement.length > 0 && settlement.every((f) => f.status === 'pass') && c.transfers?.length === 3
  const sections: Section[] = [
    {
      title: 'Verification inputs',
      fields: [
        ['Delivery', 'Private licensed WAV or listening WAV with private evidence backup, embedded claims'],
        ['Review inputs', inputSummary ?? 'Supplied brief, trust policy and validator snapshot.'],
      ],
    },
    {
      title: 'Requested use',
      fields: [
        ['Campaign', c.campaignId],
        ['Recipient', c.recipientId],
        ['Use', c.useCode === 1 ? 'Advertising campaign (1)' : c.useCode],
        ['Use at', utc(c.useAt)],
      ],
    },
    {
      title: 'Review evidence',
      fields: [
        ['Edition digest', c.editionDigest],
        ['Master PCM digest', c.masterDigest],
        ['Order digest', c.orderDigest],
        ['Editor key (claimed)', manifest?.edition.editor],
        ['Backup used', c.backupUsed ? 'Yes' : 'No'],
        ['Policy ID', c.policyId],
        ['Policy SHA-256', c.policyHash],
        ['Policy issued', utc(c.policyDate)],
        ...(c.pqAlgorithm ? [['PQ algorithm', c.pqAlgorithm] as const] : []),
        ...(c.pqKeyIds?.length ? [['PQ key IDs', c.pqKeyIds.join(', ')] as const] : []),
      ],
    },
    {
      title: certified ? 'Matched payments' : 'Payment claims / not certified',
      fields: [
        ['Network ID', c.networkId ?? manifest?.purchase.networkId],
        ['Transaction', c.txHash ?? manifest?.edition.transactionHash],
        ['Ledger', c.ledger],
        ['Purchased at', utc(c.purchasedAt)],
      ],
    },
  ]

  if (manifest) {
    for (const [slot, item] of manifest.purchase.items.entries()) {
      const transfer = certified ? c.transfers?.[slot] : null
      sections[2]!.fields.push(
        ['Slot ' + slot + ' amount', (transfer?.stroops ?? item.price) + ' stroops'],
        ['Payee', transfer?.payee ?? item.payee],
      )
    }
  }

  const findingRows: Field[] = []
  for (const f of findings) {
    findingRows.push([f.check + ' / ' + f.target, f.status.toUpperCase() + '  ' + f.reason])
    if (f.detail) findingRows.push(['Detail', f.detail])
    if (f.expected != null) findingRows.push(['Expected', f.expected])
    if (f.actual != null) findingRows.push(['Actual', f.actual])
  }
  sections.push({ title: 'All findings', fields: findingRows })

  if (manifest) {
    for (const [slot, t] of manifest.privateTerms.entries()) {
      const item = manifest.purchase.items[slot]!
      sections.push({
        title: 'Slot ' + slot + ' / ' + ['Drums', 'Bass', 'Keys'][slot],
        fields: [
          ['Musician key', item.musician],
          ['Source digest', item.source],
          ['Agreement status', isVerified(report, slot) ? 'Verified signature and commitment' : 'Unverified'],
          ['Agreement SHA-256', await agreementHash(t.agreement)],
          ['Terms commitment', item.terms],
          ['Standing grant starts', utc(item.validFrom)],
          ['Standing grant ends', utc(item.validUntil)],
          ['Minimum price in stroops', item.minPrice],
          ['Allowed permissions', permissions(item.allowedFlags)],
          ['Campaign', t.campaignId],
          ['Recipient', t.recipientId],
          ['Editor key', t.editor],
          ['Use code', t.useCode],
          ['From (inclusive)', utc(t.validFrom)],
          ['Until (exclusive)', utc(t.validUntil)],
          ['Grant flags', t.flags + ' / ' + permissions(t.flags)],
          ['Fixed arrangement', t.initialRecipe ?? 'None'],
          ['Agreement text', t.agreement],
        ],
      })
    }
  }
  return Object.freeze({
    generated,
    overall,
    failed: findings.filter((f) => f.status === 'fail').length,
    unknown: findings.filter((f) => f.status === 'unknown').length,
    sections: Object.freeze(
      sections.map((section) =>
        Object.freeze({
          title: section.title,
          fields: Object.freeze(
            section.fields.map(([label, value]) =>
              Object.freeze({
                label,
                text:
                  value == null ? 'Unavailable' : typeof value === 'string' ? value : JSON.stringify(value),
              }),
            ),
          ),
        }),
      ),
    ),
  })
}
