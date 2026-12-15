import { useEffect, useRef, useState } from 'react'
import type { Policy, SignedOrder } from '@stemproof/stellar'
import { ConsentBoard, type Round } from '../offers/ConsentBoard'
import { loadSource, storeSource } from '../media/sourceStore'
import type { MonoSource } from '../media/import'
import { createProject, originalMix, prepareProject, randomId, type Arrangement, type Project } from './project'
import { ensureEditable, listDrafts, revisedDraft, saveDraft, type Draft } from './draft'

const parts = ['Drums', 'Bass', 'Keys']
const times = [['validFrom', 'Use from (UTC)'], ['validUntil', 'Use until (UTC, exclusive)']] as const
const fields = [['inFrame', 'In'], ['outFrame', 'Out'], ['startFrame', 'Start'], ['gainQ16', 'Gain Q16']] as const
type Props = { policy: Policy, onOrder: (order: SignedOrder) => void | Promise<void> }
type Prepared = Awaited<ReturnType<typeof prepareProject>> & { draft: Draft, sources: MonoSource[] }
const reason = (e: unknown) => e instanceof Error ? e.message : 'Could not update the local project.'

function Listen({ file }: { file: File }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const value = URL.createObjectURL(file)
    setUrl(value)
    return () => URL.revokeObjectURL(value)
  }, [file])
  return <audio controls preload="none" src={url} />
}

function ArrangementEditor({ recipe, change }: { recipe: Arrangement, change: (value: Arrangement) => void }) {
  return <fieldset>
    <legend>Original arrangement</legend>
    <p>Use whole frames at 48 kHz. Out is exclusive. Unity gain is 65536.</p>
    <label>Master frames <input type="number" required min={1} max={1440000}
      value={recipe.masterFrames || ''} onChange={e => change({...recipe, masterFrames:e.target.valueAsNumber})}/></label>
    {recipe.tracks.map((track, i) => {
      const update = (patch: Partial<typeof track>) => change({...recipe,
        tracks: recipe.tracks.map((t, index) => index === i ? {...t,...patch} : t) })
      return <fieldset key={i}>
        <legend>{parts[i]}</legend>
        {fields.map(([name,label]) => <label key={name}>{label}
          <input type="number" required min={0} max={name === 'gainQ16' ? 131072 : 1440000}
            value={Number.isFinite(track[name]) ? track[name] : ''}
            onChange={e => update({[name]: e.target.valueAsNumber})}/>
        </label>)}
        <label><input type="checkbox" checked={track.mute} onChange={e => update({mute:e.target.checked})}/> Mute</label>
      </fieldset>
    })}
  </fieldset>
}

export function ProjectForm(props: Props) {
  return <ProjectEditor key={props.policy.policyId} {...props}/>
}

function ProjectEditor({policy, onOrder}: Props) {
  const [project, setProject] = useState(createProject)
  const [files, setFiles] = useState<(MonoSource | null)[]>([null,null,null])
  const [prepared, setPrepared] = useState<Prepared>()
  const [drafts, setDrafts] = useState<Awaited<ReturnType<typeof listDrafts>>>([])
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [error, setError] = useState('')
  const revision = useRef(0)
  const writes = useRef(Promise.resolve())
  const sources = files.filter((s): s is MonoSource => s !== null)

  useEffect(() => {
    listDrafts(policy).then(setDrafts).catch(e => setError(reason(e)))
  }, [policy, prepared])

  function edit(patch: Partial<Project>) {
    setProject({...project, ...patch})
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await fn() }
    catch (e) { setError(reason(e)) }
    finally { setBusy(false) }
  }

  async function attach(file: File, slot: number) {
    const source = await storeSource(file)
    if (files.some((s,i) => i !== slot && s?.digest === source.digest)) {
      throw new Error('Choose a different recording for each part.')
    }
    if (files[slot]?.digest !== source.digest) edit({recipe:null})
    setFiles(files.map((s,i) => i === slot ? source : s))
  }

  async function open(draft: Draft, updatedAt = 0) {
    await writes.current
    await ensureEditable(policy, draft.project, updatedAt)
    const restored = await Promise.all(draft.digests.map(digest => loadSource(digest)))
    const data = await prepareProject(draft.project, restored, policy)
    revision.current = updatedAt || await saveDraft(policy, draft, 0)
    setFiles(restored)
    setProject(draft.project)
    setPrepared({...data, draft, sources:restored})
  }

  function changeRound(round: Round) {
    if (!prepared || locked) return
    const draft = {...prepared.draft, round}
    writes.current = writes.current.then(async () => {
      revision.current = await saveDraft(policy, draft, revision.current)
    })
    writes.current.catch(e => setError(reason(e)))
  }

  return <section>
    <h2>Advertising campaign</h2>

    <p>For testnet advertising use only. Recordings and agreements stay in this browser. Share the files privately. Checkout publishes recording hashes that can reveal reuse.</p>
    {!prepared && drafts.length > 0 && <details>
      <summary>Resume a saved project</summary>
      {drafts.map(row => <button type="button" key={row.key} disabled={busy || (!!row.status && row.status !== 'failed')}
        onClick={() => run(async () => {
          if (!row.status) return open(row.data as Draft,row.updatedAt)
          const revised = await revisedDraft(policy,row.data as Draft,row.updatedAt)
          const restored = await Promise.all(revised.digests.map(digest => loadSource(digest)))
          setFiles(restored)
          setProject(revised.project)
          revision.current = 0
        })}>
        {row.status === 'failed' ? 'Revise with new quotes and consents · ' : row.status ? 'See orders · ' : ''}
        {new Date(row.updatedAt).toLocaleString()} · {row.key.slice(-12)}
      </button>)}
    </details>}
    <form onSubmit={e => {
      e.preventDefault()
      if (!busy && !prepared) void run(() => open({project, digests:sources.map(s => s.digest)}))
    }}>
      <fieldset disabled={busy || !!prepared}>
        <legend>Project details</legend>
        <label>Campaign ID<input required pattern="[a-f0-9]{64}" value={project.campaignId}
          onChange={e => edit({campaignId:e.target.value})}/></label>
        <label>Recipient ID<input required pattern="[a-f0-9]{64}" value={project.recipientId}
          onChange={e => edit({recipientId:e.target.value})}/></label>
        <p>Share both IDs with the client for their independent brief.</p>
        <label>Payer G account<input required autoComplete="off" value={project.payer}
          onChange={e => edit({payer:e.target.value})}/></label>
        <label>Authorized editor<select required value={project.editor} onChange={e => edit({editor:e.target.value})}>
          <option value="">Choose from the independent roster</option>
          {policy.signers.filter(s => s.role === 'editor').map(s =>
            <option key={s.publicKey} value={s.publicKey}>{s.displayLabel} · {s.publicKey}</option>)}
        </select></label>
        <p>These dates cover use of the recording. Each musician sets a separate deadline for payment.</p>
        {times.map(([name,label]) => <label key={name}>{label}
          <input type="datetime-local" step="1" required
            value={project[name] ? new Date(Number(project[name]) * 1000).toISOString().slice(0,19) : ''}
            onChange={e => edit({[name]: e.target.value ? String(e.target.valueAsNumber / 1000) : ''})}/>
        </label>)}
      </fieldset>
      <fieldset disabled={busy || !!prepared}>
        <legend>Recordings</legend>
        <p>Choose three distinct mono PCM16 WAVs at 48 kHz, up to 30 seconds each. Changing a recording resets the arrangement.</p>
        {parts.map((part,i) => <div key={part}>
          <label>{part} WAV<input type="file" accept=".wav" onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void run(() => attach(file,i))
          }}/></label>
          {files[i] && <><p>{files[i].frames} frames · <code>{files[i].digest}</code></p>
            <Listen file={files[i].file}/></>}
        </div>)}
        <label><input type="checkbox" disabled={sources.length !== 3} checked={!!project.recipe}
          onChange={e => edit({recipe:e.target.checked ? originalMix(sources) : null})}/>
          Lock the original arrangement if any musician prohibits recuts
        </label>
        {project.recipe && <ArrangementEditor recipe={project.recipe} change={recipe => edit({recipe})}/>}
        {!prepared && <button type="submit" disabled={sources.length !== 3}>Save and prepare requests</button>}
      </fieldset>
    </form>
    {error && <p role="alert">{error}</p>}
    {prepared && <>
      <p>Order ID <code>{project.orderId}</code></p>
      <button type="button" disabled={busy || locked} onClick={() => run(async () => {
        await writes.current
        await ensureEditable(policy, project, revision.current)
        edit({orderId:randomId()})
        setPrepared(undefined)
      })}>Start a revision with new quotes and consents</button>
      <ConsentBoard key={project.orderId} context={prepared.context} terms={prepared.terms}
        sources={prepared.sources} policy={policy} initialRound={prepared.draft.round}
        onChange={changeRound} locked={locked || busy} onReady={(purchase, privateTerms) => {
          if (busy || locked) return
          setLocked(true)
          void run(async () => {
            try {
              await writes.current
              await ensureEditable(policy, project, revision.current)
              await onOrder({profile:policy.epoch, purchase, privateTerms})
            } catch (e) {
              setLocked(false)
              throw e
            }
          })
        }}/>
    </>}
  </section>
}

