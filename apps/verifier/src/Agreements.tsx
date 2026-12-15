import { Fingerprint, StatusBadge } from '@stemproof/ui'
import type { Review } from './types'
import { date } from './files'
import { isVerified } from './report/originals'
import { permissions } from './report/model'
import { amount, stems } from './Payments'

const rightLabels = [
  'Distribution',
  'Source handoff',
  'Trim',
  'Offset',
  'Gain',
  'Mute',
  'Recut',
]

export function Agreements({ review }: { review: Review }) {
  const { manifest, report } = review
  if (!manifest) return null
  return (
    <section className="agreements-section">
      <div className="section-head">
        <h3>Agreements</h3>
        <div className="editor-ref">
          <span>Edition editor</span>
          <Fingerprint label="Editor key" value={manifest.edition.editor} />
        </div>
      </div>
      {manifest.privateTerms.map((grant, i) => {
        const item = manifest.purchase.items[i]!
        const checks = report.findings.filter((f) => f.target === 'slot:' + i && f.check === 'recognition')
        const recognized = checks.length > 0 && checks.every((f) => f.status === 'pass')
        const verified = isVerified(report, i)
        const grantedBits = rightLabels.filter((_, bit) => (grant.flags & (1 << bit)) !== 0)
        return (
          <div className="agreement" key={i}>
            <div className="agreement-head">
              <div className="flex items-center gap-2 flex-wrap">
                <strong>{stems[i]}</strong>
                <Fingerprint label={stems[i] + ' key'} value={item.musician} />
                <StatusBadge tone={recognized ? 'pass' : 'unknown'}>
                  {recognized ? 'Recognized' : 'Identity unconfirmed'}
                </StatusBadge>
              </div>
              <span className="numeric">{amount(item.price)}</span>
            </div>
            <div className="permission-chips">
              {grantedBits.length > 0 ? (
                grantedBits.map((label) => (
                  <span key={label} className="perm-chip">
                    {label}
                  </span>
                ))
              ) : (
                <span className="perm-chip muted">No edit/distribution bits</span>
              )}
              {Boolean(grant.flags & 128) && (
                <StatusBadge tone="warn">Human review required</StatusBadge>
              )}
            </div>
            <details className="sp-disclosure agreement-details">
              <summary>
                <span>{verified ? 'Verified original agreement' : 'Unverified original agreement'}</span>
                <span className="summary-hint">Terms, dates &amp; signed text</span>
              </summary>
              <dl className="values">
                <dt>Campaign</dt>
                <dd><Fingerprint label="Granted campaign" value={grant.campaignId} /></dd>
                <dt>Recipient</dt>
                <dd><Fingerprint label="Granted recipient" value={grant.recipientId} /></dd>
                <dt>Editor</dt>
                <dd><Fingerprint label="Granted editor" value={grant.editor} /></dd>
                <dt>Use code</dt>
                <dd className="numeric">{grant.useCode}</dd>
                <dt>From</dt>
                <dd>{date(grant.validFrom)}</dd>
                <dt>Before</dt>
                <dd>{date(grant.validUntil)}</dd>
                <dt>Permissions</dt>
                <dd>{permissions(grant.flags)}</dd>
              </dl>
              <pre dir="auto">{grant.agreement}</pre>
            </details>
          </div>
        )
      })}
    </section>
  )
}
