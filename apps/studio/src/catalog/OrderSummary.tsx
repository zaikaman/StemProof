import { useEffect, useRef, useState } from 'react'
import { IconRefresh, ProductionSummary, Spinner, StatusBadge, type BadgeTone } from '@stemproof/ui'
import { listProducerReviews } from './api'
import { latestDecision } from './latestDecision'
import type { Journal } from './payment'
import type { Saved } from './arrangement'
import { useOptionalWallet } from '../wallet/WalletContext'
import { assetSymbolFor } from './rules'

type DecisionState = {
  scope: string
  message: string
  badge: string
  tone: BadgeTone
  failed: boolean
}

function classifyDecision(message: string): Pick<DecisionState, 'badge' | 'tone'> {
  if (/different preview/i.test(message)) return { badge: 'Different preview', tone: 'unknown' }
  if (message.includes('Changes requested')) return { badge: 'Changes requested', tone: 'warn' }
  if (message.includes('Approved')) return { badge: 'Approved', tone: 'pass' }
  return { badge: 'Unknown', tone: 'unknown' }
}

function failureMessage(error: unknown) {
  const reason =
    error instanceof Error && error.message.trim()
      ? error.message.trim().replace(/[.!?]+$/, '')
      : 'Could not reach the review service'
  return `${reason}. Delivery approval remains unknown.`
}

export function OrderSummary({ entry, ledger }: { entry: Journal | Saved; ledger?: number | undefined }) {
  const [decision, setDecision] = useState<DecisionState>()
  const [checkingScope, setCheckingScope] = useState<string>()
  const requestRef = useRef(0)
  const wallet = useOptionalWallet()
  const eligible =
    ('state' in entry
      ? entry.state === 'settled'
      : entry.attempt?.stage === 'confirmed' || Boolean(entry.proof && entry.ledger)) &&
    wallet?.account === entry.account &&
    entry.account === entry.order.purchase.payer
  const id = entry.editionDigest
  const scope = eligible && id ? `${id}:${entry.txHash}:${entry.digest}:${entry.account}` : ''
  useEffect(() => {
    return () => {
      requestRef.current += 1
    }
  }, [scope])
  if (!eligible || !wallet) return null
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
  const active = scope && decision?.scope === scope ? decision : undefined
  const isChecking = Boolean(scope && checkingScope === scope)
  const summaryApproval =
    active && !active.failed && active.message !== 'Unknown' ? active.message : undefined
  const detailText = isChecking
    ? 'Checking latest decision…'
    : active?.message === 'Unknown'
      ? 'No verified delivery decision found. Delivery approval remains unknown.'
      : active?.message
  async function checkDecision(editionId: string, activeWallet: NonNullable<typeof wallet>, activeScope: string) {
    const req = ++requestRef.current
    setCheckingScope(activeScope)
    try {
      const reviews = await listProducerReviews(activeWallet)
      if (req !== requestRef.current) return
      const message = latestDecision(reviews, editionId, entry.txHash, entry.digest)
      setDecision({ scope: activeScope, message, ...classifyDecision(message), failed: false })
    } catch (error) {
      if (req !== requestRef.current) return
      setDecision({
        scope: activeScope,
        message: failureMessage(error),
        badge: 'Check failed',
        tone: 'fail',
        failed: true,
      })
    } finally {
      if (req === requestRef.current) setCheckingScope(undefined)
    }
  }
  return (
    <div className="sp-order-summary" style={{ minWidth: 0 }}>
      {id && (
        <div className="sp-order-decision">
          <div className="sp-order-decision-bar">
            <button
              type="button"
              className="fc-btn fc-btn-sm fc-btn-secondary"
              disabled={isChecking}
              aria-busy={isChecking}
              onClick={() => void checkDecision(id, wallet, scope)}
            >
              {isChecking ? <Spinner size={13} /> : <IconRefresh size={13} />}
              {isChecking ? 'Checking…' : 'Check latest decision'}
            </button>
            {!isChecking && active && <StatusBadge tone={active.tone}>{active.badge}</StatusBadge>}
          </div>
          {detailText && (
            <p
              key={!isChecking && active?.failed ? 'alert' : 'status'}
              className="sp-order-decision-detail"
              data-tone={isChecking ? 'info' : active?.tone}
              role={!isChecking && active?.failed ? 'alert' : 'status'}
            >
              {detailText}
            </p>
          )}
        </div>
      )}
      <ProductionSummary
        key={id ?? entry.digest}
        data={{
          ...(summaryApproval ? { approval: summaryApproval } : {}),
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
