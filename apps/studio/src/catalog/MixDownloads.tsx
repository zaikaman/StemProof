import { useState, type ReactNode } from 'react'
import {
  IconDownload,
  IconFile,
  IconShieldCheck,
  PreviewPermission,
  productionPackage,
  type ReviewLink,
} from '@stemproof/ui'
import { LicenseFace } from './LicenseFace'
import { Receipt } from './LicenseScreen'
import { OrderSummary } from './OrderSummary'
import { download } from './api'
import type { createReviewLink } from './api'
import { recordDownload } from '../workspace/campaignStore'
import type { Delivery } from './arrangement'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'

export function MixDownloads({
  reference,
  files,
  label,
  link,
  publish,
  revoke,
}: {
  reference?: ReactNode
  files: Delivery
  label: string
  link: ReviewLink | undefined
  publish: (input: Parameters<typeof createReviewLink>[1]) => void
  revoke: () => void
}) {
  const [previewAllowed,permit]=useState(false)
  const [consent, approve] = useState(false)
  const [hours, expire] = useState(72)
  const [copied, copy] = useState(false)
  const url = link ? location.origin + '/#review/' + link.token : ''
  const create = () => {
    if (!consent) return
    const decoder = new TextDecoder()
    const { orderId, orderDigest, txHash, recipeHex } = files
    publish({
      projectTitle: label.slice(0, 120),
      campaignLabel: label.slice(0, 240),
      previewAllowed,expiresInHours: hours,
      multitrack: true,
      versions: [
        {
          versionNumber: 1,
          label: 'Master · ' + files.edition,
          notes: 'Licensed stereo master',
          recipeHex,
          durationSeconds: files.frames / 48000,
          wav: new Blob([files.wav.slice()], { type: 'audio/wav' }),
        },
      ],
      delivery: {
        file: new File([files.backup.slice()], prefix + '.stpf'),
        orderId,
        orderDigest,
        txHash,
        deliveryIndex: 0,
        briefJson: decoder.decode(files.brief),
        reviewKitJson: JSON.stringify({
          policy: decoder.decode(files.policy),
          validators: decoder.decode(files.validators),
        }),
      },
    })
    approve(false)
    copy(false)
  }
  const fileButton = (name: string, data: Uint8Array, hint: string) => (
    <button onClick={() => { download(prefix + '-' + name, data); recordDownload(files.txHash, name) }}>
      <IconFile size={18} />
      <span>{name}<small>{hint}</small></span>
      <IconDownload size={17} />
    </button>
  )
  const prefix = label.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 75) + '-' + files.edition
  return (
    <div className="fc-console license-sheet studio-license">
      <div className="license-delivery">
        <LicenseFace campaign={label} client="Licensed master" frames={files.frames} recordings={files.recordings} />
        <p className="ar-confirm"><IconShieldCheck size={18} />Verified offline at ledger {files.ledger}</p>
        <h2>Download your mix</h2>
        <div className="ar-files">
          <button className="delivery-zip"
            onClick={() => {
              const file = productionPackage(prefix, files.wav, files.backup)
              download(file.name, file)
              recordDownload(files.txHash, 'Private delivery ZIP')
            }}
          >
            <IconDownload size={18} />
            <span>
              Private delivery ZIP<small>Listening WAV, backup and instructions. Contains original recordings. Authorized recipients only.</small>
            </span>
          </button>
          <h3>Individual files</h3>
          {fileButton('master.wav', files.wav, 'Listening WAV')}
          {fileButton('master.stpf', files.backup, 'Private evidence backup with original recordings and agreements. Authorized recipients only.')}
          <h3>Offline verification</h3>
          <p>Send the brief separately. Confirm the policy and validators with a trusted source.</p>
          {fileButton('brief.json', files.brief, 'Campaign brief')}
          {fileButton('policy.json', files.policy, 'Trusted verification settings')}
          {fileButton('validators.toml', files.validators, 'Validator list')}
          {(files.saved?.order.purchase.items.some((i) => i.pqKeyId != null) || files.saved?.viewKeyRef || files.saved?.zkProofRef) && (
            <p className="sp-field-hint">
              {[
                files.saved?.order.purchase.items.some((i) => i.pqKeyId != null) ? 'Includes ML-DSA-44 key references (.stemproof-pq).' : null,
                files.saved?.viewKeyRef ? 'Includes view-key reference (.spview).' : null,
                files.saved?.zkProofRef ? 'Includes ZK proof reference (.stpf).' : null,
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          )}
        </div>
        {reference}
      </div>
      <div className="delivery-receipt">
        {files.saved && <>
          <Receipt order={files.saved} />
          <OrderSummary entry={files.saved} ledger={files.ledger} />
        </>}
        <details className="delivery-share">
          <summary>Share a private client link</summary>
          <div className="ar-handoff">
            <p className="sp-field-hint">The preview plays the listening WAV. Delivery restrictions also apply to preview export.</p>
            {link?<p>Decision export · {link.previewAllowed?'Receipt and approved preview':'Receipt only'}</p>:<PreviewPermission allowed={previewAllowed} set={permit}/>}
            {link ? (
              <>
                <label>
                  Private link
                  <input className="sp-input" readOnly value={url} onFocus={(e) => e.target.select()} />
                </label>
                <p>
                  Expires {new Date(link.expiresAt).toLocaleString()}. Revoking access cannot recall downloaded files.
                </p>
                <div className="ar-import">
                  <button
                    className={secondary}
                    onClick={async (e) => {
                      const field = e.currentTarget.closest('.ar-handoff')?.querySelector('input')
                      try {
                        await navigator.clipboard.writeText(url)
                        copy(true)
                      } catch {
                        field?.select()
                      }
                    }}
                  >
                    {copied ? 'Copied' : 'Copy link'}
                  </button>
                  <button className={secondary} onClick={revoke}>
                    Revoke link
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  Anyone with this link can download the listening WAV, private evidence backup with original recordings, agreement
                  terms and campaign brief. Send only to an authorized recipient.
                </p>
                <div className="ar-import">
                  {[24, 72, 168].map((n) => (
                    <button key={n} className={secondary} aria-pressed={hours === n} onClick={() => expire(n)}>
                      {n / 24} {n === 24 ? 'day' : 'days'}
                    </button>
                  ))}
                </div>
                <label className="ar-consent">
                  <input type="checkbox" checked={consent} onChange={(e) => approve(e.target.checked)} />I authorize
                  sharing the originals and private terms.
                </label>
                <button className="fc-btn fc-btn-primary" disabled={!consent} onClick={create}>
                  Create licensed link
                </button>
              </>
            )}
          </div>
        </details>
      </div>
    </div>
  )
}
