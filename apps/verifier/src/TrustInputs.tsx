import { Fingerprint, IconCheck, IconFile, IconX, formatUtcSeconds } from '@stemproof/ui'
import { BriefBuilder } from './BriefBuilder'
import type { External } from './files'
import type { Preview, Selection } from './session'

const labels: Record<External, string> = {
  brief: 'Campaign brief',
  policy: 'Trust policy',
  validators: 'Validator set',
}

const shortLabels: Record<External, string> = {
  brief: 'Brief',
  policy: 'Policy',
  validators: 'Validators',
}

function PreviewChip({ kind, data }: { kind: External; data: Preview }) {
  const { values: v, digest } = data
  const field = (key: string) => {
    const value = v[key]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }

  return (
    <div className="trust-chip">
      <span className="trust-chip-kind">{shortLabels[kind]}</span>
      {kind === 'brief' && field('campaignId') && (
        <>
          <strong className="trust-chip-label"><bdi>{field('label')}</bdi></strong>
          <span className="trust-chip-sep">·</span>
          <span>{formatUtcSeconds(field('useAt'))}</span>
          <span className="trust-chip-sep">·</span>
          <Fingerprint label="Campaign ID" value={field('campaignId')} />
          <Fingerprint label="Recipient ID" value={field('recipientId')} />
        </>
      )}
      {kind === 'policy' && field('policyId') && (
        <>
          <span>{formatUtcSeconds(field('issuedAt'))}</span>
          <span className="trust-chip-sep">·</span>
          <span className="numeric">{field('firstLedger')}–{field('lastLedger')}</span>
        </>
      )}
      <Fingerprint label={labels[kind] + ' SHA-256'} value={digest} />
    </div>
  )
}

export function TrustToolbar({ session }: { session: Selection }) {
  return (
    <div className="trust-toolbar" role="group" aria-label="Independent trust inputs">
      {(['brief', 'policy', 'validators'] as const).map((kind) => {
        const file = session.files[kind]
        return (
          <div key={kind} className={'trust-pill' + (file ? ' loaded' : '')}>
            <label className="fc-btn fc-btn-secondary fc-btn-sm trust-pill-btn">
              <input
                type="file"
                className="sr-only"
                data-testid={kind}
                aria-label={labels[kind]}
                accept={kind === 'validators' ? '.toml,text/plain' : '.json,application/json'}
                onChange={(event) => {
                  const picked = event.target.files?.[0]
                  if (picked) session.select(kind, picked)
                  event.target.value = ''
                }}
              />
              {file ? <IconCheck size={13} className="text-[var(--pass)]" /> : <IconFile size={13} />}
              <span>{shortLabels[kind]}</span>
              {file && <bdi className="trust-pill-file">{file.name}</bdi>}
            </label>
            {file && (
              <button
                type="button"
                className="trust-pill-remove"
                data-testid={'remove-' + kind}
                aria-label={'Remove ' + labels[kind]}
                onClick={() => session.select(kind)}
              >
                <IconX size={12} />
              </button>
            )}
          </div>
        )
      })}
      <BriefBuilder onApply={(generated) => session.select('brief', generated)} />
    </div>
  )
}

export function TrustDetailsBar({ session }: { session: Selection }) {
  const entries = (['brief', 'policy', 'validators'] as const).filter((k) => session.previews[k])
  if (!entries.length && !session.error) return null
  return (
    <div className="trust-details-bar">
      {entries.map((kind) => (
        <PreviewChip key={kind} kind={kind} data={session.previews[kind]!} />
      ))}
      {session.error && (
        <p role="alert" className="sp-alert sp-alert-fail w-full mt-2">
          {session.error}
        </p>
      )}
    </div>
  )
}
