import type { ReactNode } from 'react'
import {
  Fingerprint,
  IconCheck,
  IconClock,
  SleevePrint,
  StatusBadge,
  formatUtcSeconds,
} from '@stemproof/ui'
import { RecordingCover } from './RecordingCover'
import { ReportRecording } from './ReportRecording'
import { assetSymbolFor } from './rules'
import { formatAssetWithSymbol } from '../orders/money'
import { editRights, packName, type Listing } from './arrangement'
import { seconds } from '../timeline/ArrangementLane'

export function RecordingRow({
  row,
  price,
  count,
  audition,
  groups,
  children,
}: {
  row: Listing
  price: string
  count?: number
  groups?: ReactNode
  audition?: ReactNode
  children?: ReactNode
}) {
  const pack = packName(row)
  const stemAsset = assetSymbolFor(row.grant)
  const edits = editRights.filter(([bit]) => row.grant.allowedFlags & bit).map(([, label]) => label)
  return (
    <div className="ar-record">
      <div className="ar-cover" data-tone={parseInt(row.grant.source.slice(0, 2), 16) % 3}>
        {row.seeded ? <RecordingCover stem={row} pack={pack} /> : <SleevePrint id={row.grant.source} />}
        {audition}
      </div>
      <div className="ar-track">
        <strong>{row.title}</strong>
        {row.seeded && <span>{[pack, pack ? row.tags?.[1] : row.tags?.[0], 'Project-controlled demo'].filter(Boolean).join(' · ')}</span>}
        <span>
          {row.artistName} · {row.channels === 2 ? 'Stereo' : 'Mono'} · {Number(seconds(row.frames).toFixed(2))} s
          {row.genre && ' · ' + row.genre}
          {row.bpm && ' · ' + row.bpm + ' BPM'}
          {row.musicalKey && ' · ' + row.musicalKey}
          {count !== undefined && ' · ' + count + (count === 1 ? ' clip' : ' clips')}
        </span>
      </div>
      <strong className="ar-price">
        {price === '0' ? `Yours · 0 ${stemAsset}` : formatAssetWithSymbol(price, stemAsset)}
      </strong>
      {children}
      <details className="ar-terms-details">
        <summary>License terms</summary>
        <div className="ar-agreement">
          <div className="ar-terms-head">
            <span className="ar-terms-label">Agreement</span>
            <StatusBadge tone={edits.length === editRights.length ? 'pass' : edits.length ? 'info' : 'warn'}>
              {edits.length === editRights.length
                ? 'All edits allowed'
                : edits.length
                  ? `${edits.length} edits allowed`
                  : 'No edits allowed'}
            </StatusBadge>
          </div>
          <p className="ar-terms-copy">{row.agreement}</p>
          {row.grant.pqKeyId && (
            <div className="ar-terms-cell">
              <span className="ar-terms-label">Ed25519 + ML-DSA-44 grant</span>
              <Fingerprint label={row.title + ' ML-DSA-44 key'} value={row.grant.pqKeyId} />
            </div>
          )}
          <div className="ar-terms-section">
            <span className="ar-terms-label">Permitted edits</span>
            <div className="ar-terms-chips">
              {edits.length ? (
                edits.map((label) => (
                  <span className="ar-terms-chip" key={label}>
                    <IconCheck size={11} />
                    {label}
                  </span>
                ))
              ) : (
                <span className="ar-terms-chip ar-terms-chip-muted">None</span>
              )}
            </div>
          </div>
          <div className="ar-terms-meta">
            <div className="ar-terms-cell">
              <span className="ar-terms-label">Ends before</span>
              <span className="ar-terms-value">
                <IconClock size={12} />
                {formatUtcSeconds(row.grant.validUntil)}
              </span>
            </div>
            <div className="ar-terms-cell">
              <span className="ar-terms-label">
                {row.grant.payeeMuxId != null ? 'Treasury payout' : 'Payout wallet'}
              </span>
              <Fingerprint label={row.title + ' payout wallet'} value={row.grant.payee} />
              {row.grant.payeeMuxId != null && (
                <span className="sp-field-hint sp-mono" style={{ marginTop: 2 }}>
                  Routing ID {row.grant.payeeMuxId}
                </span>
              )}
            </div>
          </div>
          {(groups || audition) && (
            <div className="ar-terms-foot">
              {groups}
              {audition && <ReportRecording id={row.id} multi />}
            </div>
          )}
        </div>
      </details>
    </div>
  )
}
