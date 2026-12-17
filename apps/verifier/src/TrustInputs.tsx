import { useRef, useState } from 'react'
import { authenticate, ConnectedTrust, projectScope, Provenance, type Managed } from '@stemproof/ui'
import { managedInputs, saveCampaign } from './campaign'
import { provenance } from './files'
import {
  Dialog,
  readReviewKit,
  Fingerprint,
  IconArrowRight,
  IconCheck,
  IconFile,
  IconChevronDown,
  IconX,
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

function PreviewChip({ kind, data }: { kind: External; data: Preview }) {
  const { values: v, digest } = data
  const field = (key: string) => {
    const value = v[key]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  }

  return (
    <div className="trust-chip flex flex-wrap items-center gap-x-2 gap-y-1.5 py-2 border-b border-[var(--border-faint)] last:border-b-0 text-sm">
      <strong className="trust-chip-kind text-xs uppercase tracking-wide text-[var(--muted)]">
        {shortLabels[kind]}
      </strong>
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

export function TrustToolbar({
  session,
  brief,
  deliveryScope,
}: {
  session: Selection
  brief?: boolean
  deliveryScope?: import('@stemproof/ui').Scope | undefined
}) {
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
            onClick={(event) => {
              const hideFiles = kind !== 'brief' && !showOptions && !(kind === 'policy' ? validators : policy)
              if (hideFiles) options.current?.focus()
              else event.currentTarget.parentElement?.querySelector('input')?.focus()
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
  type Saved = { project: string; space: string; title: string; workspace: string; label: string }
  const [saved, list] = useState<Saved[]>()
  const [selected, choose] = useState<Saved>()
  const fixed = deliveryScope ?? projectScope()
  const scope = fixed ?? selected
  const [connected, setConnected] = useState(!!scope && (!deliveryScope || !!session.roots.current.length))
  const [showOptions, setShowOptions] = useState(false)
  const roots = session.roots
  const managed = policy && provenance.get(policy)
  const latest = useRef(session)
  latest.current = session
  const clear = () => {
    const { policy, validators, ...rest } = latest.current.files
    if (policy && provenance.get(policy)?.packet.payload.brief) delete rest.brief
    latest.current.replace(rest)
    fail('')
  }
  const apply = (m: Managed) => {
    provenance.set(m.files.policy, m)
    latest.current.replace({ ...latest.current.files, ...managedInputs(m) })
    fail('')
  }
  function input(name: string, root: boolean) {
    return (
      <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
        <input
          className="sr-only"
          aria-label={name}
          type="file"
          accept=".json"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            const run = session.run.current
            try {
              if (file.size > 1048576) throw Error()
              const data = JSON.parse(await file.text())
              if (run !== session.run.current) return
              if (root) {
                roots.current = []
                if (!Array.isArray(data) || !data.length) throw Error()
                roots.current = data
                clear()
              } else {
                const result = await authenticate(data, roots.current, scope, true)
                if (run === session.run.current) apply(result)
              }
            } catch {
              if (run !== session.run.current) return
              if (root) roots.current = []
              clear()
              fail(
                'Review required. Confirm the separate root and obtain a signed package covering the purchase.',
              )
            }
          }}
        />
        {name}
      </label>
    )
  }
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
          {!fixed &&
            import.meta.env.STEMPROOF_SITE &&
            location.protocol === 'https:' &&
            (saved?.length ? (
              <select
                className="sp-select"
                aria-label="Saved campaign"
                value={selected?.project || ''}
                onChange={(e) => {
                  const next = saved.find((s) => s.project === e.target.value)
                  const { brief, policy, validators, ...recordings } = session.files
                  session.replace(recordings)
                  fail('')
                  choose(next)
                  setConnected(!!next)
                }}
              >
                <option value="">Choose a saved campaign</option>
                {saved.map((s) => (
                  <option key={s.project} value={s.project}>
                    {s.workspace} · {s.title} · {s.label}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={async () => {
                  try {
                    const response = await fetch('/api/v1/campaigns', {
                      cache: 'no-store',
                      redirect: 'error',
                      signal: AbortSignal.timeout(8000),
                    })
                    if (!response.ok) throw Error()
                    const campaigns: Saved[] = await response.json()
                    if (!Array.isArray(campaigns)) throw Error()
                    list(campaigns)
                    fail(campaigns.length ? '' : 'No client-confirmed campaigns yet.')
                  } catch {
                    fail('Sign in through Inbox to open a saved campaign.')
                  }
                }}
              >
                Saved campaigns
              </button>
            ))}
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
            {scope && connected
              ? 'Check the signed project records and client confirmation.'
              : 'Open an independently verified review kit, or choose More review options for a signed package or separate files.'}
          </p>
        </div>
        <div className="trust-toolbar">
          {scope && connected ? (
            <div>
              <ConnectedTrust key={scope.project} scope={scope} historical onOpen={apply} onClear={clear} />
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => {
                  clear()
                  setConnected(false)
                }}
              >
                Use independent review files
              </button>
            </div>
          ) : (
            <>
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
                        fail('This kit could not be opened. Get a fresh copy from a trusted source.')
                      }
                    }
                  }}
                />
                <IconFile size={13} /> {policy && validators ? 'Replace review kit' : 'Open review kit'}
              </label>
              <button
                type="button"
                ref={options}
                className="review-options-toggle"
                aria-expanded={showOptions}
                onClick={() => setShowOptions((open) => !open)}
              >
                More review options <IconChevronDown size={14} />
              </button>
              <div className="trust-toolbar review-files" hidden={!showOptions && !policy && !validators}>
                {pick('policy')}
                {pick('validators')}
              </div>
              {showOptions && (
                <div className="review-managed">
                  <strong>Managed review</strong>
                  <p className="sp-field-hint">
                    Confirm the issuer roots through a separate trusted channel. Never use roots from the producer or the
                    WAV.
                  </p>
                  <div className="trust-toolbar mt-3">
                    {input('Independent roots', true)}
                    {input('Signed package', false)}
                  </div>
                </div>
              )}
            </>
          )}
          {managed && <Provenance managed={managed} />}
          {managed?.packet.payload.brief && (
            <button
              className="fc-btn fc-btn-primary fc-btn-sm"
              type="button"
              onClick={() => saveCampaign(managed)}
            >
              Save Campaign.spcheck
            </button>
          )}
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
  const [open, setOpen] = useState(false)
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
        <>
          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => setOpen(true)}>
            <IconFile size={13} />
            View file identifiers
          </button>
          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector inspector-wide">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Trust file identifiers</Dialog.Title>
                    <Dialog.Description>
                      Cryptographic digests and metadata loaded into this verification session.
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
                <div className="flex flex-col gap-2 mt-4">
                  {entries.map((kind) => (
                    <PreviewChip key={kind} kind={kind} data={session.previews[kind]!} />
                  ))}
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </>
      )}
      {session.error && (
        <p role="alert" className="sp-alert sp-alert-fail w-full mt-2">
          {session.error}
        </p>
      )}
    </div>
  )
}
