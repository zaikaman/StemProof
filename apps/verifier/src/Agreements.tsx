import { useState } from 'react'
import { Dialog, Fingerprint, IconFile, IconX, StatusBadge } from '@stemproof/ui'
import type { Review } from './types'
import { date } from './files'
import { isVerified } from './report/originals'
import { permissions } from './report/model'
import { amount, stems } from './Payments'

const rightLabels = ['Distribution', 'Source handoff', 'Trim', 'Offset', 'Gain', 'Mute', 'Recut']

export function Agreements({ review }: { review: Review }) {
  const { manifest, report } = review
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null)
  if (!manifest) return null
  const activeGrant = selectedSlot !== null ? manifest.privateTerms[selectedSlot] : undefined
  const activeItem = selectedSlot !== null ? manifest.purchase.items[selectedSlot] : undefined
  return (
    <section className="agreements-section">
      <div className="section-head">
        <h3>Agreements</h3>
        <div className="editor-ref">
          <span>Edition editor</span>
          <Fingerprint label="Editor key" value={manifest.edition.editor} />
        </div>
      </div>
      <p className="sp-field-hint agreements-source">
        Agreement text and grant claims come from the producer-supplied edition. Verified means the signature
        and commitment match the brief and review kit you loaded.
      </p>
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
              <div className="flex items-center gap-2 flex-wrap">
                <span className="numeric">{amount(item.price)}</span>
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => setSelectedSlot(i)}
                >
                  <IconFile size={13} />
                  {verified ? 'Verified original agreement' : 'Unverified original agreement'}
                </button>
              </div>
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
              {Boolean(grant.flags & 128) && <StatusBadge tone="warn">Human review required</StatusBadge>}
            </div>
          </div>
        )
      })}
      {selectedSlot !== null && activeGrant && activeItem && (
        <Dialog.Root open onOpenChange={(open) => !open && setSelectedSlot(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector inspector-wide" aria-label="Signed agreement">
              <div className="sp-modal-head">
                <div>
                  <Dialog.Title>
                    {stems[selectedSlot]} ·{' '}
                    {isVerified(report, selectedSlot)
                      ? 'Verified original agreement'
                      : 'Unverified original agreement'}
                  </Dialog.Title>
                  <Dialog.Description>
                    {amount(activeItem.price)} · Terms, dates &amp; signed text
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                    aria-label="Close"
                  >
                    <IconX size={15} />
                  </button>
                </Dialog.Close>
              </div>
              <dl className="values mt-4">
                <dt>Campaign</dt>
                <dd>
                  <Fingerprint label="Granted campaign" value={activeGrant.campaignId} />
                </dd>
                <dt>Recipient</dt>
                <dd>
                  <Fingerprint label="Granted recipient" value={activeGrant.recipientId} />
                </dd>
                <dt>Editor</dt>
                <dd>
                  <Fingerprint label="Granted editor" value={activeGrant.editor} />
                </dd>
                <dt>Use code</dt>
                <dd className="numeric">{activeGrant.useCode}</dd>
                <dt>From</dt>
                <dd>{date(activeGrant.validFrom)}</dd>
                <dt>Before</dt>
                <dd>{date(activeGrant.validUntil)}</dd>
                <dt>Permissions</dt>
                <dd>{permissions(activeGrant.flags)}</dd>
                <dt>Signed minimum</dt>
                <dd>{amount(activeItem.minPrice)}</dd>
                <dt>Allowed edits and use</dt>
                <dd>{permissions(activeItem.allowedFlags)}</dd>
                <dt>Standing grant window</dt>
                <dd>
                  {date(activeItem.validFrom)} – {date(activeItem.validUntil)}
                </dd>
                <dt>Agreement digest</dt>
                <dd>
                  <Fingerprint label="Agreement SHA-256" value={activeItem.agreementDigest} />
                </dd>
              </dl>
              <pre dir="auto" className="agreement-pre mt-4">
                {activeGrant.agreement}
              </pre>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </section>
  )
}
