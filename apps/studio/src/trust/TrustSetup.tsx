import { isLiveSite } from '../webOrigin'
import { EditorEnrollment } from './EditorEnrollment'
import { lazy, Suspense, useCallback, useState } from 'react'
import {
  ConnectedTrust,
  GridTick,
  IconArrowRight,
  IconChevronDown,
  IconFile,
  IconKey,
  Instrument,
  ListRowsSkeleton,
  projectScope,
  provisionedRoots,
  readReviewKit,
  SleevePrint,
  StatusBadge,
  StudioHeading,
  teamLinks,
  type TrustSnapshot,
} from '@stemproof/ui'
import { validatePolicy } from '@stemproof/generated/stemproof.js'
import { resolveProfile, type Policy } from '@stemproof/stellar'
import { PolicyEnroll, type TrustBundle } from './PolicyEnroll'

const SharedProjects = lazy(() => import('../Team').then(m => ({ default: m.SharedProjects })))

async function read(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size || file.size > 131_072) {
    throw Error('Select both trust files, up to 128 KiB each.')
  }
  return new Uint8Array(await file.arrayBuffer())
}

export function TrustSetup({
  onOpen,
  guided = false,
  chooseProject = false,
  reviewer = false,
}: {
  guided?: boolean
  chooseProject?: boolean
  reviewer?: boolean
  onOpen: (trust: TrustBundle) => void
}) {
  const [tab, setTab] = useState<'open' | 'enroll'>('open')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [policyName, setPolicyName] = useState('')
  const [validatorsName, setValidatorsName] = useState('')
  const [showSeparate, setShowSeparate] = useState(!guided || reviewer)
  const scope = projectScope()
  const [attempt, retry] = useState(0)
  const [independent, selectIndependent] = useState(false)
  const [trustInfo, setTrustInfo] = useState<TrustSnapshot | null | undefined>(undefined)
  const handleTrustInfo = useCallback((info: TrustSnapshot | undefined) => {
    setTrustInfo(info ?? null)
  }, [])
  if (!scope && chooseProject && !independent && location.protocol === 'https:' && provisionedRoots().length)
    return (
      <section className="fc-band">
        <p className="room-note">Choose the shared project that approved this mix. We’ll check its signing and payout details.</p>
        <Suspense fallback={<ListRowsSkeleton rows={2} compact label="Opening shared projects…" />}>
          <SharedProjects connect={(space, project) => {
            const url = new URL(location.href)
            url.searchParams.set('space', space)
            url.searchParams.set('project', project)
            history.replaceState(history.state, '', url)
            setTrustInfo(undefined)
            retry(value => value + 1)
          }} />
        </Suspense>
        <button type="button" className="sp-link-btn mt-3" onClick={() => selectIndependent(true)}>
          Import a reviewed team instead
        </button>
      </section>
    )
  if (scope && !reviewer && !independent) {
    const peopleHref = '?' + new URLSearchParams({ space: scope.space, project: scope.project }) + teamLinks.people
    const roster = trustInfo?.roster ?? []
    const hasEditor =
      Boolean(trustInfo?.ready) ||
      roster.some((r) => r.role === 'editor') ||
      Boolean(trustInfo?.bindings.some((b) => b.role === 'editor'))
    const hasPart = (part: 'drums' | 'bass' | 'keys') =>
      Boolean(
        trustInfo?.ready ||
          roster.some((r) => r.role === 'musician' && r.part.toLowerCase() === part) ||
          trustInfo?.bindings.some((b) => b.role === 'musician' && b.part.toLowerCase() === part),
      )
    const seats = [
      {
        key: 'editor',
        label: 'Editor',
        detail: 'Signs the final mix WAV',
        verified: hasEditor,
        actionNeeded: Boolean(!hasEditor && trustInfo?.producer && trustInfo.automatic && trustInfo.available),
        icon: <IconKey size={18} />,
      },
      {
        key: 'drums',
        label: 'Drums',
        detail: 'Musician · signing key and payout wallet',
        verified: hasPart('drums'),
        actionNeeded: false,
        icon: <Instrument index={0} />,
      },
      {
        key: 'bass',
        label: 'Bass',
        detail: 'Musician · signing key and payout wallet',
        verified: hasPart('bass'),
        actionNeeded: false,
        icon: <Instrument index={1} />,
      },
      {
        key: 'keys',
        label: 'Keys',
        detail: 'Musician · signing key and payout wallet',
        verified: hasPart('keys'),
        actionNeeded: false,
        icon: <Instrument index={2} />,
      },
    ]
    const verifiedCount = seats.filter((s) => s.verified).length
    const badge =
      trustInfo === undefined
        ? { tone: 'neutral' as const, label: 'Checking roster' }
        : trustInfo === null || !trustInfo.available
          ? { tone: 'fail' as const, label: 'Review required' }
          : trustInfo.ready || verifiedCount === 4
            ? { tone: 'pass' as const, label: '4 of 4 verified' }
            : { tone: 'warn' as const, label: `${verifiedCount} of 4 verified` }

    return (
      <>
        {!guided && (
          <StudioHeading
            title="Signing and payouts"
            actions={
              <>
                <a className="fc-btn fc-btn-secondary fc-btn-sm" href={peopleHref}>
                  Manage team
                </a>
                <a className="fc-btn fc-btn-ghost fc-btn-sm" href="#projects">
                  All projects
                </a>
              </>
            }
          >
            <p>
              Verify the editor and three musicians on Stellar Testnet before opening the studio. Test XLM has no cash value.
            </p>
          </StudioHeading>
        )}
        <section className="fc-band trust-setup-band">
          {!guided && (
            <>
              <GridTick className="fc-tick-bl" />
              <GridTick className="fc-tick-br" />
            </>
          )}
          {guided && (
            <div className="section-head mb-4">
              <h2>Signing and payouts</h2>
              <a className="fc-btn fc-btn-secondary fc-btn-sm" href={peopleHref}>
                Manage team
              </a>
            </div>
          )}
          <div className="fc-console trust-roster-console">
            <div className="console-header-bar trust-console-head">
              <div className="trust-project-id">
                <SleevePrint id={scope.project} />
                <div className="trust-project-meta">
                  <strong>
                    <bdi>{trustInfo?.projectTitle || 'Shared project'}</bdi>
                  </strong>
                  <span className="sp-mono">Project {scope.project.slice(0, 8)} · Stellar Testnet</span>
                </div>
              </div>
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
            </div>

            <EditorEnrollment
              scope={scope}
              trustInfo={trustInfo}
              refresh={() => {
                setTrustInfo(undefined)
                retry((a) => a + 1)
              }}
            />

            <div className="trust-roster-section">
              <div className="trust-roster-head">
                <h4>Required signers</h4>
                {trustInfo?.producer && !trustInfo.ready && verifiedCount < 4 && (
                  <a className="sp-link-btn" href={peopleHref}>
                    Invite musicians <IconArrowRight size={13} />
                  </a>
                )}
              </div>
              <div className="trust-roster-rows">
                {seats.map((seat) => (
                  <div key={seat.key} className="trust-roster-row">
                    <span className="trust-roster-icon" aria-hidden="true">
                      {seat.icon}
                    </span>
                    <div className="trust-roster-meta">
                      <strong>{seat.label}</strong>
                      <span>{seat.detail}</span>
                    </div>
                    <StatusBadge
                      tone={seat.verified ? 'pass' : seat.actionNeeded ? 'warn' : 'neutral'}
                    >
                      {seat.verified ? 'Verified' : seat.actionNeeded ? 'Action needed' : 'Waiting'}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            </div>

            <div className="trust-status-row">
              <ConnectedTrust
                key={attempt}
                scope={scope}
                historical={false}
                layout="bar"
                onInfo={handleTrustInfo}
                onClear={() => setError('')}
                onOpen={(managed) => {
                  const { policy, validators } = managed.packet.payload
                  const bytes = new TextEncoder().encode(policy)
                  const snapshot = new TextEncoder().encode(validators)
                  validatePolicy(bytes, snapshot)
                  onOpen({ bytes, validators: snapshot, policy: JSON.parse(policy), managed })
                }}
              />
              {error && (
                <p role="alert" className="sp-alert sp-alert-fail m-0">
                  {error}
                </p>
              )}
            </div>

            <div className="console-footer-bar trust-console-foot">
              <span className="sp-field-hint">
                Roster keys and payouts are checked independently before checkout.
              </span>
              <button
                type="button"
                className="fc-btn fc-btn-ghost fc-btn-sm"
                onClick={() => selectIndependent(true)}
              >
                <IconFile size={13} />
                <span>Advanced options · Import review files</span>
              </button>
            </div>
          </div>
        </section>
      </>
    )
  }

  async function load(data: FormData | File) {
    setBusy(true)
    setError('')
    try {
      const pair =
        data instanceof File
          ? await readReviewKit(data)
          : { policy: data.get('policy'), validators: data.get('validators') }
      const [bytes, validators] = await Promise.all([read(pair.policy), read(pair.validators)])
      validatePolicy(bytes, validators)
      const policy: Policy = JSON.parse(new TextDecoder().decode(bytes))
      const network = resolveProfile(policy.epoch)
      if (
        policy.checkout !== network.checkout ||
        policy.networkPassphrase !== network.networkPassphrase ||
        policy.deploymentWasmHash !== network.deploymentWasmHash ||
        policy.nativeSac !== network.nativeSac ||
        policy.firstLedger < network.firstLedger
      ) {
        throw Error('This policy does not match the enrolled testnet deployment.')
      }
      onOpen({ bytes, validators, policy })
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Invalid policy or mismatched validator snapshot. Check the independent originals.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {!guided && (
        <>
          <StudioHeading title={tab === 'open' ? 'Open a testnet workspace' : 'Enroll a new testnet policy'}>
            <p>
              {tab === 'open'
                ? 'Confirm who can sign and where payments go. Stellar testnet uses test funds.'
                : 'Bind the Protocol 30 contract, validator snapshot and collaborator roster.'}
            </p>
          </StudioHeading>
          {!isLiveSite() && <div className="fc-band fc-band-tight">
            <div className="fc-segmented" role="group" aria-label="Trust setup method">
              <button type="button" aria-pressed={tab === 'open'} onClick={() => setTab('open')}>
                Open existing workspace
              </button>
              <button type="button" aria-pressed={tab === 'enroll'} onClick={() => setTab('enroll')}>
                Enroll a new testnet policy
              </button>
            </div>
          </div>}
        </>
      )}

      {tab === 'open' ? (
        <div className="fc-band">
          <h3>{reviewer ? 'Open the original review files' : 'Open a team setup file'}</h3>
          <p className="room-note">
            {reviewer ? (
              'Select a team file or open the original pair below. You’ll check the roster before sharing.'
            ) : isLiveSite() ? (
              <>
                <a className="sp-link-btn" href="#projects">Open a shared project</a> to use team wallets.
                For an imported file, independently confirm its source, signing keys and payout accounts.
              </>
            ) : (
              <>
                Get this file directly from your independent reviewer. It lists approved signing keys and
                payment accounts. Confirm its source separately.{' '}
                <a className="sp-link-btn" target="_blank" rel="noopener" href="#reviewer">
                  How a reviewer creates this file
                </a>
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="fc-btn fc-btn-primary relative">
              <input
                type="file"
                accept=".spteam"
                className="sr-only-file"
                aria-label="Team setup file"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void load(f)
                }}
              />
              <IconFile size={14} />
              Open team setup file
            </label>
            <button
              type="button"
              className="fc-btn fc-btn-secondary sp-chevron-toggle"
              aria-expanded={showSeparate}
              onClick={() => setShowSeparate((v) => !v)}
            >
              <span>Use separate review files</span>
              <IconChevronDown size={14} />
            </button>
          </div>
          {showSeparate && (
            <form
              className="mt-4"
              onSubmit={(e) => {
                e.preventDefault()
                void load(new FormData(e.currentTarget))
              }}
            >
              <fieldset disabled={busy} className="fieldset-reset">
                <div className="setup-files">
                  <div className="trust-console-rows">
                    <label className="trust-console-row">
                      <div className="trust-file-meta">
                        <strong>Reviewed policy</strong>
                        <span>
                          {policyName ? <bdi className="sp-mono">{policyName}</bdi> : 'policy.json'}
                        </span>
                      </div>
                      <input
                        name="policy"
                        type="file"
                        required
                        accept=".json"
                        className="sr-only-file"
                        onChange={(e) => setPolicyName(e.target.files?.[0]?.name ?? '')}
                      />
                      <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
                        <IconFile size={13} />
                        <span>{policyName ? 'Replace' : 'Browse'}</span>
                      </span>
                    </label>

                    <label className="trust-console-row">
                      <div className="trust-file-meta">
                        <strong>Validator snapshot</strong>
                        <span>
                          {validatorsName ? (
                            <bdi className="sp-mono">{validatorsName}</bdi>
                          ) : (
                            'validators.toml'
                          )}
                        </span>
                      </div>
                      <input
                        name="validators"
                        type="file"
                        required
                        accept=".toml"
                        className="sr-only-file"
                        onChange={(e) => setValidatorsName(e.target.files?.[0]?.name ?? '')}
                      />
                      <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
                        <IconFile size={13} />
                        <span>{validatorsName ? 'Replace' : 'Browse'}</span>
                      </span>
                    </label>
                  </div>

                  <div className="console-footer-bar">
                    <span className="sp-field-hint">
                      {reviewer
                        ? 'Check both originals together.'
                        : 'Checked on this device. Verify the source of both files independently.'}
                    </span>
                    <button type="submit" className="fc-btn fc-btn-primary">
                      Check trust files
                    </button>
                  </div>
                </div>
              </fieldset>
            </form>
          )}
          {error && (
            <p role="alert" className="sp-alert sp-alert-fail mt-3">
              {error}
            </p>
          )}
        </div>
      ) : (
        <PolicyEnroll onOpen={onOpen} />
      )}
    </>
  )
}
