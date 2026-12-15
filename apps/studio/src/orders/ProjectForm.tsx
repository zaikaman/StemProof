import { useEffect, useRef, useState } from 'react'
import {
  GridTick,
  IconDownload,
  IconPause,
  IconPlay,
  IconUpload,
  Instrument,
  SleevePrint,
  StatusBadge,
  unixSecondsToUtcInput,
  utcInputToUnixSeconds,
} from '@stemproof/ui'
import { connectWallet, type Policy, type SignedOrder } from '@stemproof/stellar'
import { ConsentBoard, type Round } from '../offers/ConsentBoard'
import { loadSource, storeSource } from '../media/sourceStore'
import type { MonoSource } from '../media/import'
import { createProject, originalMix, prepareProject, randomId, type Arrangement, type Project } from './project'
import { ensureEditable, listDrafts, revisedDraft, saveDraft, type Draft } from './draft'

const parts = ['Drums', 'Bass', 'Keys']
const times = [
  ['validFrom', 'Use from (UTC)'],
  ['validUntil', 'Use until (UTC, exclusive)'],
] as const
const fields = [
  ['inFrame', 'In (frames)'],
  ['outFrame', 'Out (frames)'],
  ['startFrame', 'Start (frames)'],
  ['gainQ16', 'Gain (Q16)'],
] as const

type Props = { policy: Policy; onOrder: (order: SignedOrder) => void | Promise<void> }
type Prepared = Awaited<ReturnType<typeof prepareProject>> & { draft: Draft; sources: MonoSource[] }
const reason = (e: unknown) => (e instanceof Error ? e.message : 'Could not update the local project.')

function Listen({ file }: { file: File }) {
  const [url, setUrl] = useState<string>()
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    const value = URL.createObjectURL(file)
    setUrl(value)
    setPlaying(false)
    return () => URL.revokeObjectURL(value)
  }, [file])

  function toggle() {
    const el = audioRef.current
    if (!el) return
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    } else {
      el.pause()
      setPlaying(false)
    }
  }

  return (
    <div className="stem-preview">
      <audio ref={audioRef} preload="none" src={url} onEnded={() => setPlaying(false)} />
      <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={toggle}>
        {playing ? <IconPause size={13} /> : <IconPlay size={13} />}
        <span>{playing ? 'Pause' : 'Play'}</span>
      </button>
    </div>
  )
}

function ArrangementEditor({
  recipe,
  change,
}: {
  recipe: Arrangement
  change: (value: Arrangement) => void
}) {
  return (
    <fieldset className="sp-card-subtle arrangement-editor mt-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <strong>Original arrangement</strong>
        <span className="sp-field-hint">48 kHz frames · Unity gain 65536 (100%)</span>
      </div>
      <label className="sp-field mt-3">
        Master length (frames · {Number.isFinite(recipe.masterFrames) ? (recipe.masterFrames / 48000).toFixed(2) : '0.00'} s)
        <input
          type="number"
          className="sp-input sp-input-mono"
          required
          min={1}
          max={1440000}
          value={recipe.masterFrames || ''}
          onChange={(e) => change({ ...recipe, masterFrames: e.target.valueAsNumber })}
        />
      </label>

      <div className="arrangement-tracks mt-3">
        {recipe.tracks.map((track, i) => {
          const update = (patch: Partial<typeof track>) =>
            change({
              ...recipe,
              tracks: recipe.tracks.map((t, index) => (index === i ? { ...t, ...patch } : t)),
            })
          const gainPct = Number.isFinite(track.gainQ16) ? Math.round((track.gainQ16 / 65536) * 100) : 0
          return (
            <fieldset key={i} className="sp-card arrangement-track">
              <div className="flex items-center justify-between gap-2">
                <strong>{parts[i]}</strong>
                <span className="sp-mono text-xs">{gainPct}%</span>
              </div>
              <div className="arrangement-fields">
                {fields.map(([name, label]) => (
                  <label key={name} className="sp-field">
                    {label}
                    <input
                      type="number"
                      className="sp-input sp-input-mono"
                      required
                      min={0}
                      max={name === 'gainQ16' ? 131072 : 1440000}
                      value={Number.isFinite(track[name]) ? track[name] : ''}
                      onChange={(e) => update({ [name]: e.target.valueAsNumber })}
                    />
                  </label>
                ))}
              </div>
              <label className="consent-check mt-2">
                <input
                  type="checkbox"
                  checked={track.mute}
                  onChange={(e) => update({ mute: e.target.checked })}
                />
                <span>Mute</span>
              </label>
            </fieldset>
          )
        })}
      </div>
    </fieldset>
  )
}

export function ProjectForm(props: Props) {
  return <ProjectEditor key={props.policy.policyId} {...props} />
}

function ProjectEditor({ policy, onOrder }: Props) {
  const [localTitle, setLocalTitle] = useState('')
  const [project, setProject] = useState(createProject)
  const [files, setFiles] = useState<(MonoSource | null)[]>([null, null, null])
  const [fileNames, setFileNames] = useState<(string | null)[]>([null, null, null])
  const [prepared, setPrepared] = useState<Prepared>()
  const [drafts, setDrafts] = useState<Awaited<ReturnType<typeof listDrafts>>>([])
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState('')
  const revision = useRef(0)
  const writes = useRef(Promise.resolve())
  const sources = files.filter((s): s is MonoSource => s !== null)

  useEffect(() => {
    listDrafts(policy)
      .then(setDrafts)
      .catch((e) => setError(reason(e)))
  }, [policy, prepared])

  function edit(patch: Partial<Project>) {
    setProject({ ...project, ...patch })
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  async function attach(file: File, slot: number) {
    const source = await storeSource(file)
    if (files.some((s, i) => i !== slot && s?.digest === source.digest)) {
      throw new Error('Choose a different recording for each part.')
    }
    if (files[slot]?.digest !== source.digest) edit({ recipe: null })
    setFiles(files.map((s, i) => (i === slot ? source : s)))
    setFileNames(fileNames.map((n, i) => (i === slot ? file.name : n)))
  }

  async function open(draft: Draft, updatedAt = 0) {
    await writes.current
    await ensureEditable(policy, draft.project, updatedAt)
    const restored = await Promise.all(draft.digests.map((digest) => loadSource(digest)))
    const data = await prepareProject(draft.project, restored, policy)
    revision.current = updatedAt || (await saveDraft(policy, draft, 0))
    setLocalTitle(draft.title ?? '')
    setFiles(restored)
    setProject(draft.project)
    setPrepared({ ...data, draft, sources: restored })
  }

  function changeRound(round: Round) {
    if (!prepared || locked) return
    const draft: Draft = { ...prepared.draft, ...(localTitle.trim() ? { title: localTitle.trim() } : {}), round }
    writes.current = writes.current.then(async () => {
      revision.current = await saveDraft(policy, draft, revision.current)
    })
    writes.current.catch((e) => setError(reason(e)))
  }

  async function fillPayerFromWallet() {
    let wallet = null as Awaited<ReturnType<typeof connectWallet>> | null
    try {
      wallet = await connectWallet(() => {})
      edit({ payer: wallet.account })
    } finally {
      await wallet?.disconnect().catch(() => {})
    }
  }

  function exportClientBrief() {
    setError('')
    if (!/^[a-f0-9]{64}$/.test(project.campaignId) || !/^[a-f0-9]{64}$/.test(project.recipientId)) {
      setError('Campaign ID and Recipient ID must be 64 lowercase hex characters.')
      return
    }
    const useAt = project.validFrom || String(Math.floor(Date.now() / 1000))
    const payload = {
      schema: 'stemproof/brief/1',
      campaignId: project.campaignId,
      recipientId: project.recipientId,
      label: localTitle.trim() || 'Advertising campaign',
      useCode: 1,
      useAt,
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `brief-${project.campaignId.slice(0, 8)}.json`
    try {
      link.click()
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
  }

  async function copyHex(label: string, val: string) {
    try {
      await navigator.clipboard.writeText(val)
      setCopiedId(label)
      setTimeout(() => setCopiedId(''), 1800)
    } catch {
      setCopiedId('')
    }
  }

  return (
    <section aria-label="Advertising campaign">
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />

        <nav className="sp-stepper" aria-label="Licensing workflow steps">
          <span className={!prepared ? 'step active' : 'step done'}>1. Setup</span>
          <span className={prepared ? 'step active' : 'step'}>2. Approvals</span>
          <span className="step">3. Checkout</span>
          <span className="step">4. Receipt</span>
        </nav>

        <div className="section-top mt-4">
          <div className="project-identity session-banner grow">
            <SleevePrint id={project.campaignId} />
            <div>
              <h2>Advertising campaign</h2>
              <p className="section-lead">Testnet advertising flow. Recordings and agreements stay local.</p>
            </div>
          </div>
          {prepared && <StatusBadge tone="info">Round active</StatusBadge>}
        </div>

        {!prepared && drafts.length > 0 && (
          <details className="sp-card-subtle sp-disclosure mt-4">
            <summary className="font-medium text-sm flex items-center justify-between">
              <span>Resume a saved project ({drafts.length})</span>
            </summary>
            <div className="drafts-list mt-3">
              {drafts.map((row) => {
                const d = row.data as Draft
                return (
                  <button
                    type="button"
                    key={row.key}
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy || (!!row.status && row.status !== 'failed')}
                    onClick={() =>
                      run(async () => {
                        if (!row.status) return open(d, row.updatedAt)
                        const revised = await revisedDraft(policy, d, row.updatedAt)
                        const restored = await Promise.all(revised.digests.map((digest) => loadSource(digest)))
                        setLocalTitle(revised.title ?? '')
                        setFiles(restored)
                        setProject(revised.project)
                        revision.current = 0
                      })
                    }
                  >
                    <span>
                      {row.status === 'failed'
                        ? 'Revise with new quotes and consents · '
                        : row.status
                          ? 'See orders · '
                          : ''}
                      {d.title ? `${d.title} · ` : ''}
                      {new Date(row.updatedAt).toLocaleString()} · {row.key.slice(-12)}
                    </span>
                  </button>
                )
              })}
            </div>
          </details>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !prepared) {
            const draft: Draft = {
              ...(localTitle.trim() ? { title: localTitle.trim() } : {}),
              project,
              digests: sources.map((s) => s.digest),
            }
            void run(() => open(draft))
          }
        }}
      >
        <div className="fc-band">
          <GridTick className="fc-tick-bl" />
          <GridTick className="fc-tick-br" />
          <div className="section-top mb-3">
            <h3>Project details</h3>
            <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={exportClientBrief}>
              <IconDownload size={13} />
              <span>Brief JSON</span>
            </button>
          </div>
          <fieldset disabled={busy || !!prepared} className="fieldset-reset">
            <label className="sp-field">
              Local project name (optional, never on-chain)
              <input
                className="sp-input"
                maxLength={120}
                placeholder="Winter Radio Spot"
                value={localTitle}
                onChange={(e) => setLocalTitle(e.target.value)}
              />
            </label>

            <div className="grid-2 mt-3">
              <div className="sp-field">
                <div className="field-label-row">
                  <label htmlFor="project-campaign-id">Campaign ID</label>
                  <button
                    type="button"
                    className="sp-link-btn"
                    onClick={() => void copyHex('campaign', project.campaignId)}
                  >
                    {copiedId === 'campaign' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <input
                  id="project-campaign-id"
                  required
                  className="sp-input sp-input-mono"
                  pattern="[a-f0-9]{64}"
                  value={project.campaignId}
                  onChange={(e) => edit({ campaignId: e.target.value })}
                />
              </div>

              <div className="sp-field">
                <div className="field-label-row">
                  <label htmlFor="project-recipient-id">Recipient ID</label>
                  <button
                    type="button"
                    className="sp-link-btn"
                    onClick={() => void copyHex('recipient', project.recipientId)}
                  >
                    {copiedId === 'recipient' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <input
                  id="project-recipient-id"
                  required
                  className="sp-input sp-input-mono"
                  pattern="[a-f0-9]{64}"
                  value={project.recipientId}
                  onChange={(e) => edit({ recipientId: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-2 mt-3">
              <div className="sp-field">
                <div className="field-label-row">
                  <label htmlFor="project-payer-account">Payer G account</label>
                  {!prepared && (
                    <button
                      type="button"
                      className="sp-link-btn"
                      onClick={() => void run(fillPayerFromWallet)}
                    >
                      Fill from Varial
                    </button>
                  )}
                </div>
                <input
                  id="project-payer-account"
                  required
                  className="sp-input sp-input-mono"
                  autoComplete="off"
                  placeholder="G..."
                  value={project.payer}
                  onChange={(e) => edit({ payer: e.target.value })}
                />
              </div>

              <div className="sp-field">
                <div className="field-label-row">
                  <label htmlFor="project-editor-select">Authorized editor</label>
                </div>
                <select
                  id="project-editor-select"
                  required
                  className="sp-select"
                  value={project.editor}
                  onChange={(e) => edit({ editor: e.target.value })}
                >
                  <option value="">Choose from the independent roster</option>
                  {policy.signers
                    .filter((s) => s.role === 'editor')
                    .map((s) => (
                      <option key={s.publicKey} value={s.publicKey}>
                        {s.displayLabel} · {s.publicKey}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="grid-2 mt-3">
              {times.map(([name, label]) => (
                <label key={name} className="sp-field">
                  {label}
                  <input
                    type="datetime-local"
                    step="1"
                    required
                    className="sp-input"
                    value={unixSecondsToUtcInput(project[name])}
                    onChange={(e) => edit({ [name]: utcInputToUnixSeconds(e.target.value) })}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="fc-band">
          <div className="section-top mb-3">
            <div>
              <h3>Recordings</h3>
              <p className="sp-field-hint">Three distinct mono 48 kHz PCM16 WAVs, up to 30 s each.</p>
            </div>
          </div>

          <fieldset disabled={busy || !!prepared} className="fieldset-reset">
            <div className="fc-console">
              <div className="stems-console-grid">
                {parts.map((part, i) => (
                  <div key={part} className="stem-console-cell">
                    <div className="stem-card-head">
                      <Instrument index={i} />
                      <div>
                        <strong>{part} WAV</strong>
                        <span className="stem-file-label">
                          {fileNames[i] ? (
                            <bdi className="sp-mono">{fileNames[i]}</bdi>
                          ) : files[i] ? (
                            'Restored'
                          ) : (
                            '48 kHz mono'
                          )}
                        </span>
                      </div>
                      <label className="fc-btn fc-btn-secondary fc-btn-sm">
                        <input
                          type="file"
                          accept=".wav"
                          aria-label={`${part} WAV`}
                          className="sr-only-file"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            e.target.value = ''
                            if (file) void run(() => attach(file, i))
                          }}
                        />
                        <IconUpload size={13} />
                        <span>{files[i] ? 'Replace' : 'Browse'}</span>
                      </label>
                    </div>

                    {files[i] && (
                      <div className="stem-info mt-3">
                        <div className="sp-field-hint">
                          {(files[i].frames / 48000).toFixed(2)} s · {files[i].frames} frames
                        </div>
                        <code className="sp-mono stem-digest">{files[i].digest}</code>
                        <Listen file={files[i].file} />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="console-footer-bar">
                <label className="consent-check">
                  <input
                    type="checkbox"
                    disabled={sources.length !== 3}
                    checked={!!project.recipe}
                    onChange={(e) => edit({ recipe: e.target.checked ? originalMix(sources) : null })}
                  />
                  <span>Lock the original arrangement if any musician prohibits recuts</span>
                </label>

                {!prepared && (
                  <button type="submit" className="fc-btn fc-btn-primary" disabled={sources.length !== 3}>
                    Save and prepare requests
                  </button>
                )}
              </div>
            </div>

            {project.recipe && (
              <ArrangementEditor recipe={project.recipe} change={(recipe) => edit({ recipe })} />
            )}
          </fieldset>
        </div>
      </form>

      {error && (
        <div className="fc-band fc-band-tight">
          <p role="alert" className="sp-alert sp-alert-fail">
            {error}
          </p>
        </div>
      )}

      {prepared && (
        <div className="fc-band">
          <div className="sp-card-subtle flex items-center justify-between gap-3 flex-wrap mb-4">
            <div>
              <span className="sp-field-hint">Order ID</span>
              <div>
                <code className="sp-mono break-all text-xs">{project.orderId}</code>
              </div>
            </div>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              disabled={busy || locked}
              onClick={() =>
                run(async () => {
                  await writes.current
                  await ensureEditable(policy, project, revision.current)
                  edit({ orderId: randomId() })
                  setPrepared(undefined)
                })
              }
            >
              Start a revision with new quotes and consents
            </button>
          </div>

          <ConsentBoard
            key={project.orderId}
            context={prepared.context}
            terms={prepared.terms}
            sources={prepared.sources}
            policy={policy}
            initialRound={prepared.draft.round}
            onChange={changeRound}
            locked={locked || busy}
            onReady={(purchase, privateTerms) => {
              if (busy || locked) return
              setLocked(true)
              void run(async () => {
                try {
                  await writes.current
                  await ensureEditable(policy, project, revision.current)
                  await onOrder({ profile: policy.epoch, purchase, privateTerms })
                } catch (e) {
                  setLocked(false)
                  throw e
                }
              })
            }}
          />
        </div>
      )}
    </section>
  )
}
