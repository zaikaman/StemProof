import { useWallet } from '../wallet/WalletContext'
import { isLiveSite } from '../webOrigin'
import { checkAssignment, pendingAssignments } from './assignments'
import { PeopleFields } from './People'
import { parts as instruments } from '../offers/wire'
import { validateBrief, readBrief, briefNames, sameProject } from '../offers/brief'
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
  Dialog,
  Fingerprint,
  GridTick,
  IconArrowLeft,
  IconArrowRight,
  IconCopy,
  IconDownload,
  IconEdit,
  IconFolder,
  IconPause,
  IconPlay,
  IconUpload,
  IconWallet,
  IconX,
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
  automatic?: boolean
  confirmedBrief?: string | undefined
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

function ProjectEditor({ policy, onOrder, entry, confirmedBrief, automatic=false }: Props) {
  const scope = useContext(Collaboration) && principal && projectScope()
  const { wallet: connectedWallet, openModal, modalOpen } = useWallet()
  const choosingPayer = useRef(false)
  const [generation, reset] = useState(0)
  const [useTime, setUseTime] = useState('')
  const [mix, setMix] = useState<ReturnType<typeof originalMix>>()
  const [localTitle, setLocalTitle] = useState('')
  const signedBrief=confirmedBrief?validateBrief(JSON.parse(confirmedBrief)):undefined
  const [project, setProject] = useState(()=>{
    const initial=createProject()
    if(!automatic)return initial
    return {...initial,editor:policy.signers.find(s=>s.role==='editor')?.publicKey || '',
      ...(signedBrief && {pendingBrief:signedBrief})}
  })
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
  const [section, setSection] = useState<'details' | 'team' | 'recordings'>('details')
  const [showDrafts, setShowDrafts] = useState(false)
  const [showIds, setShowIds] = useState(false)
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
  useEffect(() => {
    if (!modalOpen && !connectedWallet) choosingPayer.current = false
    // Connecting to decrypt a draft must never select its payer.
    if (connectedWallet && (choosingPayer.current || (!entry && !revision.current)) && !opening && !prepared && !locked) {
      choosingPayer.current = false
      setProject(current => current.payer ? current : { ...current, payer: connectedWallet.account })
    }
  }, [connectedWallet, modalOpen, entry, opening, prepared, locked])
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
      (signedBrief && (!brief || brief.campaignId!==signedBrief.campaignId ||
        brief.recipientId!==signedBrief.recipientId || brief.useAt!==signedBrief.useAt || brief.label!==signedBrief.label)) ||
      (brief &&
        (!sameProject(brief, draft.project, draft.title ?? '', draft.project.people?.client ?? '') ||
          brief.useAt !== utcInputToUnixSeconds(draft.clientUseTime ?? '')))
    )
      throw Error('Compare the client brief and confirm the project details first.')
    if (automatic && draft.project.people?.musicians.some((person,i)=>!policy.signers.some(s=>
      s.role==='musician' && s.displayLabel.toLowerCase()===instruments[i] && s.publicKey===person.signer)))
      throw Error('Use the verified musician assigned to each part before requesting approval.')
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
    if (isLiveSite()) {
      if (connectedWallet && connectedWallet.account !== project.payer) edit({ payer: connectedWallet.account })
      else {
        choosingPayer.current = !connectedWallet
        openModal({ autoClose: true })
      }
      return
    }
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
        <a href="#projects" className="fc-btn fc-btn-secondary fc-btn-sm">
          <IconArrowLeft size={14} />
          <span>Return to projects</span>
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
          <div className="mt-4">
            <button
              type="button"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              onClick={() => setShowDrafts(true)}
            >
              <IconFolder size={14} />
              <span>Resume a saved project ({drafts.length})</span>
            </button>
            <Dialog.Root open={showDrafts} onOpenChange={setShowDrafts}>
              <Dialog.Portal>
                <Dialog.Overlay className="scrim" />
                <Dialog.Content className="inspector inspector-wide" aria-label="Resume a saved project">
                  <div className="sp-modal-head">
                    <div>
                      <Dialog.Title>Resume a saved project ({drafts.length})</Dialog.Title>
                      <Dialog.Description>
                        Pick a draft stored on this device to continue setup or review quotes.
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
                  <div className="drafts-list sp-modal-list mt-3">
                    {drafts.map((row) => {
                      const d = row.data as Draft
                      return (
                        <div key={row.key} className="sp-modal-row">
                          <div className="sp-modal-row-main">
                            <div className="sp-modal-row-title">
                              <span>{d.title || 'Untitled campaign'}</span>
                              {row.status === 'failed' ? (
                                <StatusBadge tone="warn">Needs revision</StatusBadge>
                              ) : row.status ? (
                                <StatusBadge tone="info">Order active</StatusBadge>
                              ) : (
                                <StatusBadge tone="neutral">Draft</StatusBadge>
                              )}
                            </div>
                            <p className="sp-field-hint mt-1">
                              {new Date(row.updatedAt).toLocaleString()} · {row.key.slice(-12)}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="fc-btn fc-btn-secondary fc-btn-sm"
                            disabled={busy || (!!row.status && row.status !== 'failed')}
                            onClick={() => {
                              setShowDrafts(false)
                              void run(async () => {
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
                            }}
                          >
                            {row.status === 'failed'
                              ? 'Revise with new quotes and consents · '
                              : row.status
                                ? 'See orders · '
                                : 'Open · '}
                            {d.title ? `${d.title} · ` : ''}
                            {new Date(row.updatedAt).toLocaleString()} · {row.key.slice(-12)}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </div>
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
      {!prepared && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (busy || prepared || needsReview || pending.length) return
            if (!/^[a-f0-9]{64}$/.test(project.campaignId) || !/^[a-f0-9]{64}$/.test(project.recipientId)) {
              setSection('details')
              setShowIds(true)
              setError('Campaign ID and Recipient ID must be 64 lowercase hex characters.')
              return
            }
            if (!project.payer.trim() || !project.editor || !project.validFrom || !project.validUntil) {
              setSection('details')
              setError('Enter the payment wallet address, editor, and license start and end times.')
              return
            }
            const draft: Draft = {
              ...(localTitle.trim() ? { title: localTitle.trim() } : {}),
              project,
              round: { quotes: [null, null, null], consents: [null, null, null], frozen: false },
              mix,
              clientUseTime: useTime,
              digests: sources.map((s) => s.digest),
            }
            void run(() => open(draft, revision.current))
          }}
        >
          <div className="fc-band fc-band-tight">
            <div className="sp-section-nav">
              <div className="fc-segmented" role="group" aria-label="Project setup sections">
                <button
                  type="button"
                  aria-pressed={section === 'details'}
                  onClick={() => setSection('details')}
                >
                  1. Details &amp; brief
                </button>
                <button
                  type="button"
                  aria-pressed={section === 'team'}
                  onClick={() => setSection('team')}
                >
                  2. Team &amp; roster{pending.length ? ` (${pending.length} pending)` : ''}
                </button>
                <button
                  type="button"
                  aria-pressed={section === 'recordings'}
                  onClick={() => setSection('recordings')}
                >
                  3. Recordings &amp; mix ({sources.length}/3)
                </button>
              </div>
              {!prepared && <small role="status">{saveLabel}</small>}
            </div>
            {(localTitle.trim() || sources.length > 0 || entry?.data.setupOnly) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-[var(--border-faint)]">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--alpha-72)]">
                  <strong>{localTitle.trim() || 'Untitled campaign'}</strong>
                  <StatusBadge tone={sources.length === 3 ? 'pass' : 'info'}>
                    {sources.length}/3 stems{sources.length === 3 && mix ? ' · Mix ready' : ''}
                  </StatusBadge>
                  <StatusBadge tone={pending.length === 0 ? 'pass' : 'info'}>
                    {pending.length === 0 ? 'Roster matched' : `${pending.length} pending`}
                  </StatusBadge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {section !== 'team' && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      onClick={() => setSection('team')}
                    >
                      Review team
                    </button>
                  )}
                  {section !== 'recordings' && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      onClick={() => setSection('recordings')}
                    >
                      Edit mix
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {section === 'details' && (
            <div className="fc-band">
              <GridTick className="fc-tick-bl" />
              <GridTick className="fc-tick-br" />
              <div className="section-top mb-3 project-fields">
                <div>
                  <h3>Project details &amp; client brief</h3>
                  {confirmedBrief && !prepared && <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy || locked} onClick={()=>void run(async()=>edit({pendingBrief:await readBrief(new File([confirmedBrief],'Client campaign.json'))}))}>
                    Review confirmed campaign
                  </button>}
                  <p className="sp-field-hint">
                    Set the license window, payment wallet, editor, and client-approved brief.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy || needsReview}
                    onClick={exportClientBrief}
                  >
                    <IconDownload size={13} />
                    <span>Download client brief</span>
                  </button>
                  <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
                    <IconUpload size={13} />
                    <span>Import client brief</span>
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
                </div>
              </div>
              <fieldset disabled={busy || !!prepared} className="fieldset-reset">
                <div className="grid-2">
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
                </div>

                <BriefComparison
                  project={project}
                  title={localTitle}
                  time={useTime}
                  needsReview={needsReview}
                  accept={useBrief}
                  cancel={() => edit({ pendingBrief: null })}
                />

                <div className="grid-2 mt-3">
                  <div className="sp-field">
                    <div className="field-label-row">
                      <label htmlFor="project-payer-account">Payment wallet address (G account)</label>
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => void run(fillPayerFromWallet)}
                      >
                        <IconWallet size={13} />
                        <span>{connectedWallet ? (connectedWallet.account === project.payer ? 'Manage wallet' : 'Use connected wallet') : 'Connect wallet'}</span>
                      </button>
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

                <div className="sp-card-subtle mt-4 flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="sp-field-hint">Campaign ID</span>
                    <Fingerprint label="Campaign ID value" value={project.campaignId} />
                    <span className="sp-field-hint">Recipient ID</span>
                    <Fingerprint label="Recipient ID value" value={project.recipientId} />
                  </div>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => setShowIds(true)}
                  >
                    <IconEdit size={13} />
                    Edit identifiers
                  </button>
                </div>

                <Dialog.Root open={showIds} onOpenChange={setShowIds}>
                  <Dialog.Portal>
                    <Dialog.Overlay className="scrim" />
                    <Dialog.Content className="inspector inspector-wide" aria-label="Campaign and client identifiers">
                      <div className="sp-modal-head">
                        <div>
                          <Dialog.Title>Campaign and client identifiers</Dialog.Title>
                          <Dialog.Description>
                            These IDs come from the client’s brief or were created with this project. Confirm
                            them independently before requesting signatures.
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
                      <div className="grid-2 mt-4">
                        <div className="sp-field">
                          <div className="field-label-row">
                            <label htmlFor="project-campaign-id">Campaign ID</label>
                            <button
                              type="button"
                              className="fc-btn fc-btn-ghost fc-btn-sm"
                              onClick={() => void copyHex('campaign', project.campaignId)}
                            >
                              <IconCopy size={12} />
                              <span>{copiedId === 'campaign' ? 'Copied' : 'Copy'}</span>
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
                              className="fc-btn fc-btn-ghost fc-btn-sm"
                              onClick={() => void copyHex('recipient', project.recipientId)}
                            >
                              <IconCopy size={12} />
                              <span>{copiedId === 'recipient' ? 'Copied' : 'Copy'}</span>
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
                      <div className="sp-modal-footer">
                        <span className="sp-field-hint">64 lowercase hex characters each</span>
                        <Dialog.Close asChild>
                          <button type="button" className="fc-btn fc-btn-primary fc-btn-sm">
                            Done
                          </button>
                        </Dialog.Close>
                      </div>
                    </Dialog.Content>
                  </Dialog.Portal>
                </Dialog.Root>
              </fieldset>

              <div className="sp-section-pager">
                <span className="sp-field-hint">
                  Use the client’s brief if they already have one, then confirm your team roster.
                </span>
                <button
                  type="button"
                  className="fc-btn fc-btn-primary fc-btn-sm"
                  onClick={() => {
                    setSection('team')
                    window.scrollTo(0, 0)
                  }}
                >
                  <span>Next: Team &amp; roster</span>
                  <IconArrowRight size={14} />
                </button>
              </div>
            </div>
          )}

          {section === 'team' && (
            <div className="fc-band">
              <fieldset disabled={busy || !!prepared} className="fieldset-reset" id="project-team">
                <PeopleFields
                  title={localTitle}
                  automatic={automatic}
                  policy={policy}
                  people={project.people}
                  change={(people) => edit({ people })}
                />
              </fieldset>
              <div className="sp-section-pager">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => {
                    setSection('details')
                    window.scrollTo(0, 0)
                  }}
                >
                  <IconArrowLeft size={14} />
                  <span>Details &amp; brief</span>
                </button>
                <button
                  type="button"
                  className="fc-btn fc-btn-primary fc-btn-sm"
                  onClick={() => {
                    setSection('recordings')
                    window.scrollTo(0, 0)
                  }}
                >
                  <span>Next: Recordings &amp; mix</span>
                  <IconArrowRight size={14} />
                </button>
              </div>
            </div>
          )}

          {section === 'recordings' && (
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
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="sp-field-hint">
                                {(files[i].frames / 48000).toFixed(2)} s · {files[i].frames.toLocaleString()} frames
                              </span>
                              <Fingerprint label={`${part} recording`} value={files[i].digest} />
                            </div>
                            {files[i].hasMetadata && (
                              <p className="sp-field-hint mt-2">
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
                        className="fc-btn fc-btn-secondary fc-btn-sm assignment-jump"
                        onClick={() => {
                          setSection('team')
                          requestAnimationFrame(() =>
                            document.getElementById('assignment-' + pending[0])?.focus(),
                          )
                        }}
                      >
                        <IconArrowLeft size={13} />
                        <span>Review access for {pending.join(', ')}</span>
                      </button>
                    )}
                    {needsReview && (
                      <button
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        type="button"
                        onClick={() => {
                          setSection('details')
                          requestAnimationFrame(() =>
                            document.querySelector<HTMLButtonElement>('.brief-compare button')?.focus(),
                          )
                        }}
                      >
                        <IconArrowLeft size={13} />
                        <span>Resolve the client brief first</span>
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

              <div className="sp-section-pager">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => {
                    setSection('team')
                    window.scrollTo(0, 0)
                  }}
                >
                  <IconArrowLeft size={14} />
                  <span>Team &amp; roster</span>
                </button>
              </div>
            </div>
          )}
        </form>
      )}
      {!prepared && section === 'recordings' && sources.length === 3 && (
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
            <div className="flex flex-wrap items-center gap-2">
              <span className="sp-field-hint">Order ID</span>
              <Fingerprint label="Order ID" value={project.orderId} />
              <span className="sp-field-hint">Campaign ID</span>
              <Fingerprint label="Campaign ID" value={project.campaignId} />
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
                  setSection('recordings')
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
