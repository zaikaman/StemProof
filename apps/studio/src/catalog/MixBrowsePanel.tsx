import { Dialog } from '@stemproof/ui'
import type { Session } from '../audio/arrange'
import { formatAssetAmount, type AssetSymbol } from '../orders/money'
import { ManualReviewDetails } from '../supervisor/ManualReviewDetails'
import type { ManualReviewHandoff } from '../supervisor/manualReview'
import type { Listing } from './arrangement'
import { Catalog } from './MixLicense'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'

export function MixBrowsePanel({
  procurement,
  manual,
  busy,
  complete,
  published,
  target,
  session,
  requestedRows,
  requestedRecording,
  candidates,
  account,
  selected,
  loading,
  mixedAssets,
  total,
  orderAssetSymbol,
  inMix,
  otherSources,
  browsing,
  onReload,
  onStart,
  onAdd,
  onReviewLicense,
  onStartSeparateMix,
  onOpenMix,
}: {
  procurement: string | null
  manual: ManualReviewHandoff | null
  busy: boolean
  complete: boolean
  published: string
  target: number | undefined
  session: Session
  requestedRows: Listing[]
  requestedRecording: string | false | null
  candidates: Listing[]
  account: string | undefined
  selected: Listing[]
  loading: boolean
  mixedAssets: boolean
  total: bigint
  orderAssetSymbol: AssetSymbol
  inMix: boolean
  otherSources: boolean
  browsing: boolean
  onReload: () => void
  onStart: ((row: Listing) => void) | undefined
  onAdd: (row: Listing) => void
  onReviewLicense: () => void
  onStartSeparateMix: () => void
  onOpenMix: () => void
}) {
  return (
    <>
      {procurement !== null && !manual && (
        <p role="alert">This request is unavailable in this tab. Reopen it from Supervisor.</p>
      )}
      {manual && !busy && !complete && (
        <p className="sp-alert sp-alert-warn" role="alert">The requested recordings or terms are unavailable. Return to Supervisor to review the request.</p>
      )}
      {manual && <ManualReviewDetails handoff={manual} />}
      {published && <p role="status">{published}</p>}
      {target !== undefined && (
        <p>
          Replace {session.sources[target]?.name} while keeping all clip positions and
          channel settings. Only recordings that fit these edits are shown.
        </p>
      )}
      {(procurement === null || complete) && (
        <Catalog
          rows={manual ? requestedRows : requestedRecording ? candidates.filter(r => r.id === requestedRecording) : candidates}
          account={account}
          selected={selected.filter((s) => s !== session.sources[target ?? -1]?.listing)}
          loading={loading}
          reload={onReload}
          start={onStart}
          add={onAdd}
        />
      )}
      <div className="ar-total">
        {procurement !== null ? (
          <span>{complete ? 'Review the signed terms before payment.' : 'No payment sent'}</span>
        ) : (
          <span>
            {selected.length} of 16 recordings · {mixedAssets ? 'Mixed currencies' : `${formatAssetAmount(total, orderAssetSymbol)} ${orderAssetSymbol} before fees`}
          </span>
        )}
        {procurement !== null ? (
          inMix ? (
            <button className={primary} onClick={onReviewLicense}>Review license</button>
          ) : otherSources ? (
            <button className={primary} disabled={busy} onClick={onStartSeparateMix}>Start a separate mix</button>
          ) : (
            <a className={secondary} href="#supervisor">Return to Supervisor</a>
          )
        ) : browsing ? (
          <button className={primary} onClick={onOpenMix}>Open mix</button>
        ) : (
          <Dialog.Close className={primary}>Back to mix</Dialog.Close>
        )}
      </div>
    </>
  )
}
