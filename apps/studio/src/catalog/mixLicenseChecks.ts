import { formatUtcSeconds } from '@stemproof/ui'
import type { Permission } from '../../../../packages/stellar/src/permission'
import type { Session } from '../audio/arrange'
import { totalStroops } from '../orders/money'
import { reviewRecordings, type ManualReviewHandoff } from '../supervisor/manualReview'
import type { Licensing } from '../timeline/projects'
import { isPreviewOnly } from './api'
import { licenseWindow, requiredEdits, type Listing } from './arrangement'
import { assetSymbolFor, hasMixedAssets } from './rules'

export function evaluateMixLicense({
  originalSession,
  session,
  candidates,
  manual,
  account,
  licensing,
  activeOffers,
  invalid,
}: {
  originalSession: Session
  session: Session
  candidates: Listing[]
  manual: ManualReviewHandoff | null
  account: string | undefined
  licensing: Licensing
  activeOffers: Permission[]
  invalid: boolean
}) {
  const { brief } = licensing
  const scope = brief ?? licensing.ids
  const missing = (i: number) =>
    requiredEdits(session, i) & ~(session.sources[i]!.listing?.grant.allowedFlags ?? 1023)
  const conflict = session.sources.findIndex((_, i) => missing(i) !== 0)
  const selected = session.sources.flatMap((s) => (s.listing ? [s.listing] : []))
  const requestedRows = manual ? reviewRecordings(manual, candidates) : []
  const complete = requestedRows.length > 0
  const otherSources = complete && originalSession.sources.some(source =>
    !requestedRows.some(row => source.listing?.id === row.id && source.listing.grantSignature === row.grantSignature))
  const inMix = complete && !otherSources && session.sources.length === requestedRows.length &&
    requestedRows.every(row => selected.some(s => s.id === row.id))
  const mixedAssets = hasMixedAssets(selected)
  const orderAssetSymbol = selected.length && !mixedAssets ? assetSymbolFor(selected[0]!.grant) : 'XLM'
  const prices = selected.map((s) => (s.grant.payee === account ? '0' : s.grant.minPrice))
  const total = mixedAssets ? 0n : totalStroops(prices)
  const dates = selected.length ? licenseWindow(selected) : undefined
  const useAt = brief?.useAt ?? licensing.useAt
  const outside = useAt ? selected.filter(({ grant }) =>
    +useAt < +grant.validFrom || +useAt >= +grant.validUntil) : []
  const dateError = dates && +dates.validUntil > +dates.validFrom && useAt !== undefined
    && (!useAt || +useAt < +dates.validFrom || +useAt >= +dates.validUntil)
  const dateReason = dateError && dates
    ? !useAt ? 'Enter a valid time or use the license start.'
      : +useAt < +dates.validFrom
        ? 'The requested use is before the license starts on ' + formatUtcSeconds(dates.validFrom) + '.'
        : 'The requested use must be before ' + formatUtcSeconds(dates.validUntil) + '.'
    : ''
  const reviewIssue = manual && (
    !inMix ? 'The mix must contain exactly the requested recordings.' :
    manual.campaignId && manual.campaignId !== scope?.campaignId + '-' + scope?.recipientId
      ? 'Import the original campaign brief before signing.' :
    manual.privateOffer && requestedRows.some(r => !activeOffers.some(p => p.stemId === r.id && p.response && p.signature))
      ? 'Apply the signed private offer for this campaign before paying.' :
    manual.amountUnits && total !== BigInt(manual.amountUnits)
      ? 'The total differs from the original request. Check the signed terms.' :
    selected.some(r => (r.grant.allowedFlags & (manual.requiredRightsMask ?? 0)) !== (manual.requiredRightsMask ?? 0))
      ? 'The signed terms do not cover all requested rights.' : '')
  const mixIssue =
    session.sources.length !== selected.length
      ? 'Remove local files or select each local clip to register or replace it.'
      : mixedAssets
        ? 'Mixed currencies (XLM and USDC). Swap recordings so every stem uses one currency.'
      : new Set(selected.map(s => s.grant.checkout)).size > 1
        ? 'These recordings use different checkout contracts. Choose recordings signed for the same contract.'
      : selected.some(s => s.grant.allowedFlags & 1024 && +s.grant.validFrom > Date.now() / 1000)
        ? 'Wait until the signed permission starts before paying.'
      : selected.some(isPreviewOnly)
        ? 'A recording needs approval for distribution and source handoff. Request permission from its musician or replace it.'
      : conflict >= 0
        ? session.sources[conflict]!.name + ' has restricted edits. Select its clip to resolve them.'
        : invalid
          ? 'Check your clip times before licensing.'
          : dates && +dates.validUntil <= +dates.validFrom
            ? 'These licenses no longer overlap. Choose another recording.'
            : dateError
              ? brief
                ? 'The brief’s intended use is outside the license period. Replace the brief with an updated one, or remove it to enter a new campaign.'
                : 'Change the intended use time or choose “Use license start” to confirm this mix.'
              : total === 0n
                ? 'Include a paid recording from another wallet.'
                : ''
  const wallets = new Set(selected.filter(s => s.grant.payee !== account).map(s => s.grant.payee)).size

  return {
    missing,
    selected,
    requestedRows,
    complete,
    otherSources,
    inMix,
    mixedAssets,
    orderAssetSymbol,
    prices,
    total,
    dates,
    useAt,
    outside,
    dateError,
    dateReason,
    issue: reviewIssue || mixIssue,
    wallets,
  }
}
