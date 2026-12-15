import { useState } from 'react'
import { readReviewKit, Fingerprint, IconCheck, IconFile, IconX, formatUtcSeconds } from '@stemproof/ui'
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
          <strong className="trust-chip-label">
            <bdi>{field('label')}</bdi>
          </strong>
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
          <span className="numeric">
            {field('firstLedger')}–{field('lastLedger')}
          </span>
        </>
      )}
      <Fingerprint label={labels[kind] + ' SHA-256'} value={digest} />
    </div>
  )
}

export function TrustToolbar({ session, brief }: { session: Selection; brief?: boolean }) {
  const [error, fail] = useState('')
  const pick = (kind: External) => {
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
              if (picked) {
                fail('')
                session.select(kind, picked)
              }
              event.target.value = ''
            }}
          />
          {file ? <IconCheck size={13} className="text-[var(--pass)]" /> : <IconFile size={13} />}
          <span>{file ? shortLabels[kind] : 'Open ' + shortLabels[kind].toLowerCase()}</span>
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
  }
  const { policy, validators } = session.files
  return (
    <div className="review-steps" role="group" aria-label="Independent trust inputs">
      <section>
        <div>
          <h3>2. Client brief</h3>
          <p className="sp-field-hint">
            Use the brief your client approved separately. Never copy IDs from the delivered mix.
          </p>
        </div>
        <div className="trust-toolbar">
          {pick('brief')}
          <BriefBuilder
            existing={!!(session.files['wav-a'] || session.files['wav-b'])}
            initial={brief}
            onApply={(generated) => session.select('brief', generated)}
          />
        </div>
      </section>
      <section>
        <div>
          <h3>3. Independent review</h3>
          <p className="sp-field-hint">
            Get a review kit (.spteam) or both files directly from your independent reviewer.
          </p>
        </div>
        <div className="trust-toolbar">
          <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
            <input
              type="file"
              className="sr-only"
              aria-label="Review kit"
              accept=".spteam"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                const run = session.run.current
                fail('')
                try {
                  const kit = await readReviewKit(file)
                  if (run === session.run.current) session.replace({ ...session.files, ...kit })
                } catch {
                  if (run === session.run.current) {
                    const { policy, validators, ...rest } = session.files
                    session.replace(rest)
                    fail('This kit could not be opened. Ask the reviewer to export it again.')
                  }
                }
              }}
            />
            {policy && validators ? 'Replace review kit' : 'Open review kit'}
          </label>
          <details open={!!(policy || validators)}>
            <summary>Separate review files</summary>
            <div className="trust-toolbar mt-2">
              {pick('policy')}
              {pick('validators')}
            </div>
          </details>
          {error && <p role="alert">{error}</p>}
        </div>
      </section>
    </div>
  )
}

export function TrustDetailsBar({ session }: { session: Selection }) {
  const entries = (['brief', 'policy', 'validators'] as const).filter((k) => session.previews[k])
  if (!entries.length && !session.error) return null
  return (
    <div className="trust-details-bar">
      {typeof session.previews.brief?.values.label === 'string' && (
        <strong className="break-all">
          <bdi>{session.previews.brief.values.label}</bdi> ·{' '}
          {formatUtcSeconds(String(session.previews.brief.values.useAt))}
        </strong>
      )}
      {!!entries.length && (
        <details>
          <summary>View file identifiers</summary>
          {entries.map((kind) => (
            <PreviewChip key={kind} kind={kind} data={session.previews[kind]!} />
          ))}
        </details>
      )}
      {session.error && (
        <p role="alert" className="sp-alert sp-alert-fail w-full mt-2">
          {session.error}
        </p>
      )}
    </div>
  )
}
