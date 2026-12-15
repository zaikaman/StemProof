import { checkAssignment, pendingAssignments } from './assignments'
import { PeopleFields } from './People'
import { parts as instruments } from '../offers/wire'
import { readBrief, briefNames, sameProject } from '../offers/brief'
import { BriefComparison } from './BriefComparison'
import { Progress } from '../Progress'
import { db, principal } from './db'
import { projectScope } from '@stemproof/ui'
import { lazy, Suspense, useContext } from 'react'
import { Collaboration } from '../Sharing'
const ProjectSync = lazy(() => import('../ProjectSync'))
const Inbox = lazy(() => import('../Inbox'))
import { Studio } from '../timeline/Studio'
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
import { createProject, originalMix, prepareProject, randomId, type Project } from './project'
import { ensureEditable, listDrafts, revisedDraft, saveDraft, type Draft } from './draft'

const parts = ['Drums', 'Bass', 'Keys']
const times = [
  ['validFrom', 'Use from (UTC)'],
  ['validUntil', 'Use until (UTC, exclusive)'],
] as const

type Props = {
  entry?: import('../Library').Entry | undefined
  policy: Policy
  onOrder: (order: SignedOrder) => void | Promise<void>
}
type Prepared = Awaited<ReturnType<typeof prepareProject>> & { draft: Draft; sources: MonoSource[] }
function reason(e: unknown) {
  if (e instanceof Error && e.name === 'QuotaExceededError') {
    return 'Storage is full. Save your recovery files, free disk space and choose the recording again.'
  }
  return e instanceof Error ? e.message : 'Could not update the local project.'
}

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
      void el
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false))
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

export function ProjectForm(props: Props) {
  return <ProjectEditor key={props.policy.policyId} {...props} />
}

function ProjectEditor({ policy, onOrder, entry }: Props) {
  const scope = useContext(Collaboration) && principal && projectScope()
  const [generation, reset] = useState(0)
  const [useTime, setUseTime] = useState('')
  const [mix, setMix] = useState<ReturnType<typeof originalMix>>()
  const [localTitle, setLocalTitle] = useState('')
  const [project, setProject] = useState(createProject)
  const [legacy, setLegacy] = useState<Draft>()
  const pending = pendingAssignments(policy, project.people)
  const approved = project.confirmedBrief
  const needsReview =
    !!project.pendingBrief ||
    !!(
      approved &&
      (!sameProject(approved, project, localTitle, project.people?.client ?? '') ||
        approved.useAt !== utcInputToUnixSeconds(useTime))
    )
  const [files, setFiles] = useState<(MonoSource | null)[]>([null, null, null])
  const [fileNames, setFileNames] = useState<(string | null)[]>([null, null, null])
  const [prepared, setPrepared] = useState<Prepared>()
  const [drafts, setDrafts] = useState<Awaited<ReturnType<typeof listDrafts>>>([])
  const [opening, setOpening] = useState(!!entry && !entry.status)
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

  useEffect(() => {
    if (!entry || entry.status) return
    void run(async () => {
      if (!entry.key.startsWith('local/')) return open(entry.data, entry.updatedAt, true)
      const restored = await Promise.all(entry.data.digests.map(loadSource))
      const draft = {
        ...entry.data,
        setupOnly: true,
        ...(scope ? { project: { ...entry.data.project, orderId: randomId() } } : {}),
      }
      revision.current = await db.transaction('rw', db.projects, db.orders, async () => {
        const row = await db.projects.get(entry.key)
        if (row?.updatedAt !== entry.updatedAt) throw Error('Draft changed. Reopen Projects to continue.')
        const rev = await saveDraft(policy, draft, 0)
        if (!scope) await db.projects.delete(entry.key)
        return rev
      })
      setProject(draft.project)
      setLocalTitle(draft.title ?? '')
      setFiles(restored)
      setMix(draft.mix)
    }).finally(() => setOpening(false))
  }, [entry])
  const [saveLabel, setSaveLabel] = useState('')
  useEffect(() => {
    if (
      (!entry && !scope) ||
      opening ||
      busy ||
      prepared ||
      legacy ||
      locked ||
      revision.current === 0 ||
      sources.length !== 3
    )
      return
    const snapshot: Draft = {
      project,
      title: localTitle.trim(),
      mix,
      digests: sources.map((s) => s.digest),
      setupOnly: true,
      clientUseTime: useTime,
    }
    setSaveLabel('Saving…')
    const queued = writes.current.then(async () => {
      revision.current = await saveDraft(policy, snapshot, revision.current)
      if (writes.current === queued) setSaveLabel('Saved on this device')
    })
    writes.current = queued
    void queued.catch((e) => {
      setSaveLabel('Unsaved')
      setError(reason(e))
    })
  }, [project, localTitle, mix, files, useTime, prepared, legacy, locked, busy, opening, entry, policy])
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
    if (files[slot]?.digest !== source.digest) {
      setMix(undefined)
      edit({ recipe: null })
    }
    setFiles(files.map((s, i) => (i === slot ? source : s)))
    setFileNames(fileNames.map((n, i) => (i === slot ? file.name : n)))
  }

  async function saveSetup() {
    const draft: Draft = {
      project,
      digests: sources.map((s) => s.digest),
      title: localTitle.trim(),
      mix,
      clientUseTime: useTime,
      setupOnly: true,
    }
    revision.current = await saveDraft(policy, draft, revision.current)
    setDrafts(await listDrafts(policy))
  }

  async function open(draft: Draft, updatedAt = 0, resume = false) {
    await writes.current
    if (!resume) updatedAt = revision.current
    await ensureEditable(policy, draft.project, updatedAt)
    setUseTime(draft.clientUseTime ?? '')
    const restored = await Promise.all(draft.digests.map((digest) => loadSource(digest)))
    if (resume && draft.setupOnly) {
      setLegacy(undefined)
      setPrepared(undefined)
      setFiles(restored)
      setMix(draft.mix)
      setFileNames([null, null, null])
      setLocalTitle(draft.title ?? '')
      setProject(draft.project)
      revision.current = updatedAt
      return
    }
    if (resume && pendingAssignments(policy, draft.project.people).length) {
      // Preserve previously signed rounds until the producer reviews the old selections.
      setLegacy(draft)
      revision.current = updatedAt
      setProject(draft.project)
      return
    }
    const brief = draft.project.confirmedBrief
    if (
      draft.project.pendingBrief ||
      (brief &&
        (!sameProject(brief, draft.project, draft.title ?? '', draft.project.people?.client ?? '') ||
          brief.useAt !== utcInputToUnixSeconds(draft.clientUseTime ?? '')))
    )
      throw Error('Compare the client brief and confirm the project details first.')
    const data = await prepareProject(draft.project, restored, policy)
    if ((!resume || brief) && draft.clientUseTime) {
      const use = Number(utcInputToUnixSeconds(draft.clientUseTime))
      if (!use || use < Number(draft.project.validFrom) || use >= Number(draft.project.validUntil))
        throw Error(
          'The client’s intended use must be within the license period. Check the use time and dates before requesting approval.',
        )
    }
    revision.current = resume ? updatedAt : await saveDraft(policy, draft, updatedAt)
    setLocalTitle(draft.title ?? '')
    setFiles(restored)
    setProject(draft.project)
    setLegacy(undefined)
    setPrepared({ ...data, draft, sources: restored })
    window.scrollTo(0, 0)
  }

  function changeRound(round: Round) {
    if (!prepared || locked) return
    const draft: Draft = {
      ...prepared.draft,
      ...(localTitle.trim() ? { title: localTitle.trim() } : {}),
      round,
    }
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

  function useBrief() {
    const brief = project.pendingBrief ?? approved
    if (!brief) return
    const names = briefNames(brief)
    const people = project.people ?? {
      producer: '',
      musicians: instruments.map(() => ({ name: '', email: '' })),
    }
    edit({
      people: { ...people, client: names.client },
      confirmedBrief: brief,
      pendingBrief: null,
      campaignId: brief.campaignId,
      recipientId: brief.recipientId,
    })
    setLocalTitle(names.project)
    setUseTime(unixSecondsToUtcInput(brief.useAt))
    setError('')
  }

  function exportClientBrief() {
    setError('')
    if (!/^[a-f0-9]{64}$/.test(project.campaignId) || !/^[a-f0-9]{64}$/.test(project.recipientId)) {
      setError('Campaign ID and Recipient ID must be 64 lowercase hex characters.')
      return
    }
    const useAt = utcInputToUnixSeconds(useTime)
    if (!useAt) {
      setError('Confirm the intended campaign use time with the client before exporting.')
      return
    }
    if (needsReview) return
    const names = [localTitle.trim(), project.people?.client.trim() ?? '']
    const label = names.filter(Boolean).join(' · ') || 'Advertising campaign'
    if (
      !approved &&
      (label.length > 120 ||
        names.some((name) => name.includes(' · ') || /[\p{Cc}\p{Cf}]/u.test(name)) ||
        (!names[0] && names[1]))
    ) {
      setError(
        'Enter a project name. Keep the combined names under 121 characters and remove any middle dot separators or hidden characters.',
      )
      return
    }
    const payload = approved ?? {
      schema: 'stemproof/brief/1',
      campaignId: project.campaignId,
      recipientId: project.recipientId,
      label,
      useCode: 1,
      useAt,
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    )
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

  if (opening)
    return (
      <p className="fc-band" role="status">
        Opening your saved mix…
      </p>
    )
  if (legacy)
    return (
      <section className="fc-band">
        <h2>Review saved assignments</h2>
        <p className="room-note">
          This project needs a fresh account check before you can continue. Your saved responses stay in
          place. For an existing quote, select the musician who signed it or explicitly open that part to the
          roster.
        </p>
        <fieldset className="fieldset-reset" disabled={busy}>
          <PeopleFields
            title={legacy.title ?? ''}
            assignmentsOnly
            people={project.people}
            policy={policy}
            change={(people) => edit({ people })}
          />
          {error && (
            <p role="alert" className="sp-alert sp-alert-fail mt-3">
              {error}
            </p>
          )}
          <button
            type="button"
            className="fc-btn fc-btn-primary mt-4"
            disabled={pending.length > 0}
            onClick={() =>
              void run(async () => {
                legacy.round?.quotes.forEach((q, i) => {
                  if (q) checkAssignment(policy, project.people, i, q.item.musician)
                })
                await open({ ...legacy, project })
              })
            }
          >
            Save assignments and continue
          </button>
        </fieldset>
      </section>
    )
  if (entry && revision.current === 0 && error && !prepared)
    return (
      <div className="fc-band">
        <p role="alert" className="sp-alert sp-alert-fail mb-3">
          {error}
        </p>
        <a href="#projects" className="sp-link-btn">
          Return to projects
        </a>
      </div>
    )
  return (
    <section aria-label="Advertising campaign">
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />

        <Progress step={prepared ? 3 : 2} />

        <div className="section-top mt-4">
          <div className="project-identity session-banner grow">
            <SleevePrint id={project.campaignId} />
            <div>
              <h2>{localTitle || 'Advertising campaign'}</h2>
              <p className="section-lead">
                {prepared
                  ? 'Review each response before confirming the terms.'
                  : 'Choose who can edit this mix and when the client can use it. Payment uses Stellar test funds.'}
              </p>
            </div>
          </div>
          {prepared && <StatusBadge tone="info">Round active</StatusBadge>}
        </div>

        {!entry && !prepared && drafts.length > 0 && (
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
                        if (!row.status) return open(d, row.updatedAt, true)
                        const revised = await revisedDraft(policy, d, row.updatedAt)
                        const restored = await Promise.all(
                          revised.digests.map((digest) => loadSource(digest)),
                        )
                        setUseTime(revised.clientUseTime ?? '')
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

      {scope && (
        <Suspense fallback={<p role="status">Opening project sync…</p>}>
          <ProjectSync
            policy={policy}
            project={project}
            space={scope.space}
            remote={scope.project}
            disabled={busy || locked || opening}
            restore={async (draft, rev) => {
              await open(draft, rev, true)
              reset((n) => n + 1)
            }}
          />
          {!prepared && (
            <Inbox
              brief
              disabled={busy || locked}
              review={async (file) => edit({ pendingBrief: await readBrief(file) })}
            />
          )}
        </Suspense>
      )}
      <details className="project-settings" open={!prepared}>
        <summary className="fc-band fc-band-tight">Campaign, client brief and recordings</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && !prepared && !needsReview && !pending.length) {
              const draft: Draft = {
                ...(localTitle.trim() ? { title: localTitle.trim() } : {}),
                project,
                round: { quotes: [null, null, null], consents: [null, null, null], frozen: false },
                mix,
                clientUseTime: useTime,
                digests: sources.map((s) => s.digest),
              }
              void run(() => open(draft, revision.current))
            }
          }}
        >
          <div className="fc-band">
            <GridTick className="fc-tick-bl" />
            <GridTick className="fc-tick-br" />
            <div className="section-top mb-3 project-fields">
              <div>
                <h3>Project details</h3>
                {!prepared && <small role="status">{saveLabel}</small>}
              </div>
              <label className="sp-field">
                Intended use time (UTC)
                <input
                  className="sp-input"
                  type="datetime-local"
                  step="1"
                  disabled={busy || !!prepared}
                  value={useTime}
                  onChange={(e) => setUseTime(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                disabled={busy || needsReview}
                onClick={exportClientBrief}
              >
                <IconDownload size={13} />
                <span>Download client brief</span>
              </button>
            </div>
            <fieldset disabled={busy || !!prepared} className="fieldset-reset">
              <label className="sp-field">
                Project name for invitations
                <input
                  className="sp-input"
                  maxLength={120}
                  placeholder="Winter Radio Spot"
                  value={localTitle}
                  onChange={(e) => setLocalTitle(e.target.value)}
                />
              </label>

              <details className="mt-4 mb-4" id="project-team" open={!prepared}>
                <summary>Producer, client and musicians</summary>
                <PeopleFields
                  title={localTitle}
                  policy={policy}
                  people={project.people}
                  change={(people) => edit({ people })}
                />
              </details>
              <p className="sp-field-hint brief-help">
                Use the client’s brief if they already have one. Otherwise, confirm the intended use time and
                send the downloaded brief to the client separately for approval.
              </p>
              {!prepared && (
                <label className="fc-btn fc-btn-secondary relative">
                  Import client brief
                  <input
                    className="sr-only-file"
                    aria-label="Import client brief"
                    accept=".json"
                    type="file"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void run(async () => edit({ pendingBrief: await readBrief(f) }))
                    }}
                  />
                </label>
              )}
              <BriefComparison
                project={project}
                title={localTitle}
                time={useTime}
                needsReview={needsReview}
                accept={useBrief}
                cancel={() => edit({ pendingBrief: null })}
              />
              <details className="mt-4">
                <summary>Campaign and client identifiers</summary>
                <p className="sp-field-hint mt-3">
                  These IDs come from the client’s brief or were created with this project. Confirm them
                  independently before requesting signatures.
                </p>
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
              </details>
              <div className="grid-2 mt-3">
                <div className="sp-field">
                  <div className="field-label-row">
                    <label htmlFor="project-payer-account">Payment wallet address (G account)</label>
                    {!prepared && (
                      <button
                        type="button"
                        className="sp-link-btn"
                        onClick={() => void run(fillPayerFromWallet)}
                      >
                        Connect wallet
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
                    <label htmlFor="project-editor-select">Who can edit the mix?</label>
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
                          {s.displayLabel} · {s.publicKey.slice(0, 8)}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <p className="sp-field-hint mt-3">
                Connect the Stellar testnet wallet that will pay all three musicians, or paste its public
                address. You’ll review the total before authorizing checkout.
              </p>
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
                          <div className="sp-field-hint">{(files[i].frames / 48000).toFixed(2)} seconds</div>
                          <details>
                            <summary>Recording details</summary>
                            {files[i].frames} frames{' '}
                            <code className="sp-mono stem-digest">{files[i].digest}</code>
                          </details>
                          {files[i].hasMetadata && (
                            <p className="sp-field-hint">
                              Extra WAV metadata ignored. Only audio determines the fingerprint.
                            </p>
                          )}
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
                      onChange={(e) =>
                        edit({ recipe: e.target.checked ? (mix ?? originalMix(sources)) : null })
                      }
                    />
                    <span>Lock the original arrangement if any musician prohibits recuts</span>
                  </label>

                  {!prepared && pending.length > 0 && (
                    <button
                      type="button"
                      className="sp-link-btn assignment-jump"
                      onClick={() => {
                        const team = document.getElementById('project-team')
                        if (team instanceof HTMLDetailsElement) team.open = true
                        document.getElementById('assignment-' + pending[0])?.focus()
                      }}
                    >
                      Review access for {pending.join(', ')}
                    </button>
                  )}
                  {needsReview && (
                    <button
                      className="sp-link-btn"
                      type="button"
                      onClick={() =>
                        document.querySelector<HTMLButtonElement>('.brief-compare button')?.focus()
                      }
                    >
                      Resolve the client brief first
                    </button>
                  )}
                  {!prepared && (
                    <button
                      type="submit"
                      className="fc-btn fc-btn-primary"
                      disabled={needsReview || pending.length > 0 || sources.length !== 3}
                    >
                      Save and prepare requests
                    </button>
                  )}
                </div>
              </div>
            </fieldset>
          </div>
        </form>
      </details>
      {!prepared && sources.length === 3 && (
        <Studio
          key={project.orderId + sources.map((s) => s.digest).join('')}
          {...(entry ? {} : { onSave: saveSetup })}
          profile={policy.epoch}
          orderId={project.orderId}
          sources={sources}
          initial={project.recipe ?? mix ?? null}
          onChange={(value) => {
            setMix(value)
            setProject((prev) => (prev.recipe ? { ...prev, recipe: value } : prev))
          }}
        />
      )}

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
              <details>
                <summary>Order ID</summary>
                <code className="sp-mono break-all text-xs">{project.orderId}</code>
              </details>
            </div>
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              disabled={busy || locked}
              onClick={() =>
                run(async () => {
                  await writes.current
                  await ensureEditable(policy, project, revision.current)
                  revision.current = 0
                  edit({ orderId: randomId() })
                  setPrepared(undefined)
                })
              }
            >
              Start a revision with new quotes and consents
            </button>
          </div>

          <ConsentBoard
            key={project.orderId + generation}
            title={localTitle}
            people={project.people}
            brief={approved}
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
