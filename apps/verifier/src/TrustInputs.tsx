import { Fragment, useRef, useState } from 'react'
import {
  Dialog,
  readReviewKit,
  Fingerprint,
  IconCheck,
  IconFile,
  IconX,
  StatusBadge,
  formatUtcSeconds,
} from '@stemproof/ui'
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

function TrustRecord({ kind, data, source }: { kind: External; data: Preview; source: string }) {
  const { values: v, digest } = data
  const field = (key: string) => {
    const value = v[key]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }

  return (
    <section className="trust-record">
      <div className="trust-record-head">
        <h3>{shortLabels[kind]}</h3>
        <StatusBadge tone="info">{source}</StatusBadge>
      </div>
      <dl className="values">
        {kind === 'brief' && field('campaignId') && (
          <>
            <dt>Campaign</dt><dd><bdi>{field('label')}</bdi></dd>
            <dt>Intended use</dt><dd>{formatUtcSeconds(field('useAt'))}</dd>
            <dt>Campaign ID</dt><dd><Fingerprint label="Campaign ID" value={field('campaignId')} /></dd>
            <dt>Recipient ID</dt><dd><Fingerprint label="Recipient ID" value={field('recipientId')} /></dd>
          </>
        )}
        {kind === 'policy' && field('policyId') && (
          <>
            <dt>Issued</dt><dd>{formatUtcSeconds(field('issuedAt'))}</dd>
            <dt>Ledgers</dt>
            <dd className="numeric">{field('firstLedger')}–{field('lastLedger')}</dd>
          </>
        )}
        <dt>SHA-256</dt><dd><Fingerprint label={labels[kind] + ' SHA-256'} value={digest} /></dd>
      </dl>
    </section>
  )
}

export function TrustToolbar({ session, brief }: { session: Selection; brief?: boolean }) {
  const [error, fail] = useState('')
  const options = useRef<HTMLButtonElement>(null)
  const pick = (kind: External) => {
    const file = session.files[kind]
    return (
      <div key={kind} className={'trust-pill' + (file ? ' loaded' : '')}>
        <label className="fc-btn fc-btn-secondary fc-btn-sm trust-pill-btn">
          <input
            type="file"
            className="sr-only"
            data-testid={kind}
            aria-label={(file ? shortLabels[kind] : 'Open ' + shortLabels[kind].toLowerCase()) + ' (' + labels[kind] + ')'}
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
            onClick={(event) => {
              const hideFiles = kind !== 'brief' && !(kind === 'policy' ? validators : policy)
              if (hideFiles) {
                setShowOptions(false)
                requestAnimationFrame(() => options.current?.focus())
              } else event.currentTarget.parentElement?.querySelector('input')?.focus()
              session.select(kind)
            }}
          >
            <IconX size={12} />
          </button>
        )}
      </div>
    )
  }
  const { policy, validators } = session.files
  const [showOptions, setShowOptions] = useState(false)
  return (
    <div className="review-steps" role="group" aria-label="Review inputs">
      <section>
        <div>
          <div className="trust-step-title">
            <h3>2. Campaign brief</h3>
            {session.files.brief && <StatusBadge tone="info">{session.source('brief')}</StatusBadge>}
          </div>
          <p className="sp-field-hint">
            Load the brief your client approved separately. Never take IDs from the producer’s WAV.
          </p>
        </div>
        <div className="trust-toolbar">
          {pick('brief')}
          <BriefBuilder
            existing={!!(session.files['wav-a'] || session.files['wav-b'])}
            initial={brief}
            onApply={(generated) => session.select('brief', generated, 'Created here')}
          />
        </div>
      </section>
      <section>
        <div>
          <div className="trust-step-title">
            <h3>3. Review kit</h3>
          </div>
          <p className="sp-field-hint">
            Open an independently verified review kit, or choose policy and validator files from a source you
            trust, not from the producer.
          </p>
        </div>
        <div className="trust-toolbar">
          <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
            <input
              type="file"
              className="sr-only"
              aria-label={policy && validators ? 'Replace review kit' : 'Open review kit'}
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
                    const { policy: _policy, validators: _validators, ...rest } = session.files
                    session.replace(rest)
                    fail('This kit could not be opened. Get a fresh copy from a trusted source.')
                  }
                }
              }}
            />
            <IconFile size={13} /> {policy && validators ? 'Replace review kit' : 'Open review kit'}
          </label>
          {!policy && !validators && (
            <button
              type="button"
              ref={options}
              className="fc-btn fc-btn-secondary fc-btn-sm"
              aria-expanded={showOptions}
              onClick={() => setShowOptions((open) => !open)}
            >
              {showOptions ? 'Hide review options' : 'More review options'}
            </button>
          )}
          <div className="trust-toolbar review-files" hidden={!showOptions && !policy && !validators}>
            {pick('policy')}
            {pick('validators')}
          </div>
          {error && (
            <p role="alert" className="sp-alert sp-alert-fail w-full mt-2">
              {error}
            </p>
          )}
        </div>
      </section>
    </div>
  )
}

export function TrustDetailsBar({ session }: { session: Selection }) {
  const entries = (['brief', 'policy', 'validators'] as const).filter((k) => session.previews[k])
  const delivery = [
    ...(session.files['wav-a'] ? [{ label: 'Master A', source: session.source('wav-a'), file: session.files['wav-a'] }] : []),
    ...(session.files['wav-b'] ? [{ label: 'Master B', source: session.source('wav-b'), file: session.files['wav-b'] }] : []),
    ...(session.files['backup-a'] ? [{ label: 'Master A backup', source: session.source('backup-a'), file: session.files['backup-a'] }] : []),
    ...(session.files['backup-b'] ? [{ label: 'Master B backup', source: session.source('backup-b'), file: session.files['backup-b'] }] : []),
  ]
  const inputs = [
    ...delivery,
    ...(['brief', 'policy', 'validators'] as const)
      .filter(kind => session.files[kind])
      .map(kind => ({ label: shortLabels[kind], source: session.source(kind) })),
  ]
  if (!inputs.length && !session.error) return null
  return (
    <div className="trust-details-bar">
      {typeof session.previews.brief?.values.label === 'string' && (
        <div className="trust-details-meta">
          <strong className="break-all">
            <bdi>{session.previews.brief.values.label}</bdi>
          </strong>
          <span className="trust-details-date numeric">
            {formatUtcSeconds(String(session.previews.brief.values.useAt))}
          </span>
        </div>
      )}
      {inputs.length > 0 && (
        <div className="trust-sources" aria-label="Verification input sources">
          {Array.from(new Set(inputs.map(item => item.source))).map(source => (
            <span className="trust-source-group" key={source}>
              <StatusBadge tone="info">{source}</StatusBadge>
              <span>{inputs.filter(item => item.source === source).map(item => item.label).join(', ')}</span>
            </span>
          ))}
        </div>
      )}
      {(entries.length > 0 || delivery.length > 0) && (
          <Dialog.Root>
            <Dialog.Trigger className="fc-btn fc-btn-secondary fc-btn-sm">
              <IconFile size={13} />
              View input identifiers
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector inspector-wide">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Verification input identifiers</Dialog.Title>
                    <Dialog.Description>
                      Compare the brief with your client’s copy and the policy and validator fingerprints
                      with a trusted source outside this delivery.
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
                <div className="trust-records">
                  {delivery.length > 0 && (
                    <section className="trust-record">
                      <div className="trust-record-head">
                        <h3>Delivery files</h3>
                        <StatusBadge tone="neutral">Evidence to check</StatusBadge>
                      </div>
                      <dl className="values">
                        {delivery.map((item) => (
                          <Fragment key={item.label}>
                            <dt>{item.label}</dt>
                            <dd className="sp-mono">
                              <bdi>{item.file.name}</bdi> · {item.source}
                            </dd>
                          </Fragment>
                        ))}
                      </dl>
                    </section>
                  )}
                  {entries.map((kind) => (
                    <TrustRecord key={kind} kind={kind} source={session.source(kind)} data={session.previews[kind]!} />
                  ))}
                </div>
                {entries.length === 3 && (
                  <label className="flex items-start gap-2 mt-4 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={session.confirmed}
                      onChange={event => session.confirm(event.target.checked)}
                    />
                    I independently confirmed the brief, policy and validators.
                  </label>
                )}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
      )}
      {session.error && (
        <p role="alert" className="sp-alert sp-alert-fail w-full mt-2">
          {session.error}
        </p>
      )}
    </div>
  )
}
