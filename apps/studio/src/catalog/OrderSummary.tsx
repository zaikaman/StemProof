import { latestDecision } from './latestDecision'
import { useState } from 'react'
import { listProducerReviews } from './api'
import { ProductionSummary } from '@stemproof/ui'
import type { Journal } from './payment'
import type { Saved } from './arrangement'
import { useOptionalWallet } from '../wallet/WalletContext'
import { assetSymbolFor } from './rules'

export function OrderSummary({ entry, ledger }: { entry: Journal | Saved; ledger?: number | undefined }) {
  const [approval, status] = useState<{ id: string; message: string }>()
  const wallet = useOptionalWallet()
  if (
    ('state' in entry ? entry.state !== 'settled' : entry.attempt?.stage !== 'confirmed' && !(entry.proof && entry.ledger)) ||
    wallet?.account !== entry.account ||
    entry.account !== entry.order.purchase.payer
  )
    return null
  const { purchase, privateTerms } = entry.order
  const assetSymbol = assetSymbolFor({ asset: purchase.asset, nativeSac: purchase.nativeSac })
  const multi = 'ids' in entry
  const credits = purchase.items.map((item, i) => ({
    credit: multi
      ? [entry.titles?.[i], entry.artists?.[i]].filter(Boolean).join(' / ') || 'Recording ' + (i + 1)
      : [entry.stems[i]?.title, entry.stems[i]?.artistName].join(' / '),
    validFrom: item.validFrom,
    validUntil: item.validUntil,
    useCode: item.useCode,
    edits: item.grantedFlags,
  }))
  const id = entry.editionDigest
  return (
    <div className="sp-order-summary" style={{ minWidth: 0 }}>
      {id && (
        <button
          className="fc-btn fc-btn-sm fc-btn-secondary"
          onClick={async () => {
            try {
              const reviews = await listProducerReviews(wallet)
              status({ id, message: latestDecision(reviews, id, entry.txHash, entry.digest) })
            } catch {
              status({ id, message: 'Unknown' })
            }
          }}
        >
          Check latest decision
        </button>
      )}
      <ProductionSummary
        key={id ?? entry.digest}
        data={{
          ...(id && approval?.id === id && approval.message !== 'Unknown' ? { approval: approval.message } : {}),
          edition: id ?? 'order-' + entry.digest,
          network: 'Stellar Testnet',
          source: `Saved purchase · ${assetSymbol} settlement · Producer-supplied credits · Offline evidence, original capture date unknown`,
          campaign: entry.brief.campaignId,
          credits,
          transaction: entry.txHash,
          master: entry.masterDigest ?? null,
          backup: multi
            ? 'Request the matching .stpf from the producer'
            : 'Use a matching .stpf if evidence is missing.',
          checks: [
            'Settlement recorded locally. Recheck the WAV offline.',
            'Audio, scope, structure, recognition and signatures unknown until verified.',
          ],
          producer: {
            ledger: ledger ?? (multi ? (entry.ledger ?? null) : (entry.attempt?.ledger ?? entry.ledger ?? null)),
            payments: purchase.items
              .filter((i) => i.payee !== entry.account && BigInt(i.price) > 0n)
              .map((i) => ({
                wallet: i.payeeMuxId != null ? `${i.payee} (routing ID ${i.payeeMuxId})` : i.payee,
                stroops: i.price,
              })),
            agreements: privateTerms.every((t) => (t.flags & 3) === 3 && t.flags < 128)
              ? privateTerms.map((t) => t.agreement)
              : [],
          },
        }}
      />
    </div>
  )
}
