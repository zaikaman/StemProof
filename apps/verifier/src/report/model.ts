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
    settlement.length > 0 &&
    settlement.every((f) => f.status === 'pass') &&
    (manifest ? c.transfers?.length === 3 : (c.transfers?.length ?? 0) > 0)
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
        ...(c.smartAccount ? [['Smart account', c.smartAccount] as const] : []),
        ...(c.delegateId ? [['Delegate ID', c.delegateId] as const] : []),
      ],
    },
    {
      title: certified ? 'Matched payments' : 'Payment claims / not certified',
      fields: [
        ['Network ID', c.networkId ?? manifest?.purchase.networkId],
        ['Transaction', c.txHash ?? manifest?.edition.transactionHash],
        ['Ledger', c.ledger],
        ['Purchased at', utc(c.purchasedAt)],
        ['Settlement asset', c.asset ? `${c.assetSymbol ?? 'Unknown asset'} (${c.asset})` : (c.assetSymbol ?? 'XLM')],
      ],
    },
  ]

  const unitLabel = c.assetSymbol === 'USDC' ? 'USDC base units' : 'stroops'
  const paymentsSection = sections[3]!
  if (manifest) {
    for (const [slot, item] of manifest.purchase.items.entries()) {
      const transfer = certified ? c.transfers?.[slot] : null
      const muxId = transfer?.payeeMuxId ?? c.payeeMuxIds?.[slot]
      paymentsSection.fields.push(
        ['Slot ' + slot + ' amount', (transfer?.stroops ?? item.price) + ' ' + unitLabel],
        ['Payee', transfer?.payee ?? item.payee],
        ...(muxId != null ? [['Treasury routing ID', muxId] as const] : []),
      )
    }
  } else if (c.transfers?.length) {
    for (const [slot, transfer] of c.transfers.entries()) {
      const muxId = transfer.payeeMuxId ?? c.payeeMuxIds?.[slot]
      paymentsSection.fields.push(
        ['Transfer ' + (slot + 1) + ' amount', transfer.stroops + ' ' + unitLabel],
        ['Payee', transfer.payee],
        ...(muxId != null ? [['Treasury routing ID', muxId] as const] : []),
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
          ['Minimum price in ' + (c.assetSymbol === 'USDC' ? 'USDC base units' : 'stroops'), item.minPrice],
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

export type { ConfidentialReport } from '../../../../sdk/report'
import type { ConfidentialReport } from '../../../../sdk/report'

export function confidentialRows(report: ConfidentialReport) {
  const amount = report.status === 'pass' && report.amount ? report.amount.padStart(8,'0') : null
  return [
    ['Result', report.status.toUpperCase() + ' / ' + report.reason],
    ['Payout', amount ? amount.slice(0,-7) + '.' + amount.slice(-7) + ' XLM' : 'Redacted'],
    ['Proof system',report.proofSystem === 'UltraHonk-non-ZK'?'Historical / UltraHonk (non-ZK)':report.proofSystem],
    ['Testnet ledger', String(report.ledger ?? 'Unverified')],
    ['Transaction', report.tx], ['Order', report.orderId], ['Buyer', report.payer],
    ['Musician', report.payee], ['Recording digest', report.source],
  ].filter((row): row is [string,string] => !!row[1])
}

export type { ComplianceReport } from '../../../../sdk/report'
export function complianceRows(r: import('../../../../sdk/report').ComplianceReport) {
  return [
    ['Result', r.status.toUpperCase() + ' / ' + r.reason],
    ['Fee, client and agreement', 'Redacted'],
    ['Pinned vkHash', r.vkHash],
    ['Brief commitment', r.briefCommitment],
    ['Terms commitment', r.termsCommitment],
    ['Testnet ledger', r.ledger?.toString()],
    ['Transaction', r.tx],
    ['Order', r.orderId],
    ['Recording digest', r.source],
    ['Granted flags', r.grantedFlags?.toString()],
  ].filter((row): row is [string, string] => !!row[1])
}
