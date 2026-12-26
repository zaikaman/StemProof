import { Monitor, Filmstrip, usePicture } from './timeline/Picture'
import type { Picture } from './timeline/score'
import { useProject } from './timeline/ProjectShelf'
import { Transport } from './timeline/MixTransport'
import { useEffect, useRef, useState } from 'react'
import { IconArrowLeft, IconDownload, IconUpload, StudioHeading } from '@stemproof/ui'
import { ArrangementLane, seconds } from './timeline/ArrangementLane'
import { StartSignal } from './StartSignal'
import { requiredEdits } from './catalog/editions'
import {
  channel,
  duration,
  importRecording,
  getLimits,
  pack,
  type Recording,
  type Placement,
  type Session,
} from './audio/arrange'
import MixWorker from './audio/arrangeWorker?worker&inline'
import { loadWasmModule } from '@stemproof/wasm-source'
import './arrangement.css'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'

type Props = {
  Supervisor?: typeof import('./supervisor/Supervisor').Supervisor
  versionInfo?: import('./timeline/ProjectShelf').VersionInfo
  active: boolean
  onSelection?: (ids: string[]) => void
  onProject?: (project: {id: string; name: string}) => void
  onBack?: () => void
  market?: (
    session: Session,
    add: (r: Recording) => Promise<void>,
    invalid: boolean,
    replace: (i: number, r: Recording) => void,
    update: (next: Session, index: number) => void,
    project: Pick<ReturnType<typeof useProject>, 'id' | 'name' | 'ready' | 'licensing' | 'setLicensing'>,
    draft: string,
    newProject: (session: Session, name: string) => Promise<void>,
    seek: (seconds: number) => void,
    picture: Picture | undefined,
  ) => {
    share: React.ReactNode
    repair: (i: number) => React.ReactNode
    actions: React.ReactNode
    browse: React.ReactNode
    checkout: React.ReactNode
    screen: React.ReactNode
    dialogs: React.ReactNode
    busy: boolean
    panelOpen: boolean
    offers: import('../../../packages/stellar/src/permission').Permission[]
    review: () => void
  }
}

export default function Arrangement({ active, onSelection, onProject, onBack, market, Supervisor, versionInfo }: Props) {
  const [solo, setSolo] = useState(-1)
  const [copied, copy] = useState<{ clip: Placement; source: Recording }>()
  const [cue, setCue] = useState<{ seconds: number; scrub?: boolean }>()
  const [zoom, setZoom] = useState(1)
  const [snap, setSnap] = useState(480)
  const [dragging, drag] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const limits = getLimits()

  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [url, listen] = useState('')
  const worker = useRef<Worker | null>(null)
  const project = useProject(active, busy, () => {
    listen('')
    report('')
  }, versionInfo)
  const { session, selected, select, update } = project
  useEffect(() => {
    if (active && project.ready) onProject?.({id: project.id, name: project.name || 'Untitled mix'})
  }, [active, project.ready, project.id, project.name, onProject])
  const { sources, tracks, clips } = session
  const purchased = sources.length > 0 && sources.every(s => s.purchase)
  useEffect(() => {
    if (project.ready) onSelection?.(sources.flatMap(s => s.listing ? [s.listing.id] : []))
  }, [project.ready, sources, onSelection])
  useEffect(() => setSolo(-1), [sources])
  useEffect(() => setCue(undefined), [project.id])
  const frames = duration(session)
  const controls = usePicture(project.id)
  const { picture, video } = controls
  const position = useRef(0)
  function jump(frame: number) {
    setCue({ seconds: frame / 48000, scrub: true })
  }
  function importFiles(files: File[]) {
    const movies = files.filter(f => f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(f.name))
    if (movies.length > 1) return controls.report('Choose one reference video at a time.')
    if (movies[0]) controls.open(movies[0])
    void add(files.filter(f => !movies.includes(f)))
  }
  const size = sources.reduce((sum, s) => sum + s.pcm.length, 0)
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  useEffect(() => () => worker.current?.terminate(), [])
  function replace(i: number, r: Recording) {
    if (sources.some((s, n) => i !== n && s.id === r.id)) throw Error('Already in this mix.')
    if (
      size - sources[i]!.pcm.length + r.pcm.length > limits.bytes ||
      clips.some((c) => c.source === i && c.to > r.frames)
    )
      throw Error('Choose a recording that fits the clip lengths and project size.')
    update({ ...session, sources: sources.map((s, n) => (i === n ? r : s)) })
  }
  async function add(files: (File | Recording)[]) {
    if (!files.length) return
    wait(true)
    try {
      const next = { sources: [...sources], tracks: [...tracks], clips: [...clips] }
      let total = size
      for (const file of files) {
        if (
          next.sources.length >= limits.sources ||
          next.tracks.length >= limits.tracks ||
          next.clips.length >= limits.clips
        )
          throw Error('This selection exceeds the session limits.')
        const source = file instanceof File ? await importRecording(file) : file
        if (next.sources.some((s) => s.id === source.id))
          throw Error('This recording is already in the mix. Use Repeat to place another clip.')
        total += source.pcm.length
        if (total > limits.bytes) throw Error('The combined recordings exceed 128 MiB. Choose shorter files.')
        next.clips.push({
          source: next.sources.length,
          track: next.tracks.length,
          from: 0,
          to: source.frames,
          start: 0,
        })
        next.sources.push(source)
        next.tracks.push(channel())
      }
      update(next, files[0] instanceof File ? clips.length : selected)
    } catch (e) {
      if (!(files[0] instanceof File)) throw e
      report(e instanceof Error ? e.message : 'Could not open these files.')
    } finally {
      wait(false)
    }
  }
  function remove(index: number) {
    const keep = clips.filter((_, i) => index !== i)
    const used = sources.filter((_, i) => keep.some((c) => c.source === i))
    const active = tracks.filter((_, i) => keep.some((c) => c.track === i))

    update(
      {
        sources: used,
        tracks: active,
        clips: keep.map((c) => ({
          ...c,
          source: used.indexOf(sources[c.source]!),
          track: active.indexOf(tracks[c.track]!),
        })),
      },
      Math.max(0, Math.min(index, keep.length - 1)),
    )
  }
  function edit(index: number, patch: Partial<Placement>) {
    const clip = { ...clips[index]!, ...patch }
    const room = Math.max(0, clip.to - clip.from - 1)
    clip.fadeIn = Math.min(clip.fadeIn ?? 0, room)
    clip.fadeOut = Math.min(clip.fadeOut ?? 0, room - clip.fadeIn)
    update({ ...session, clips: clips.map((c, i) => (index === i ? clip : c)) })
  }
  async function render() {
    if (sources.some((s, i) => s.purchase && ((requiredEdits(session, i) & ~s.purchase.flags) || s.purchase.until <= Date.now() / 1000))) {
      report('These edits or dates fall outside the purchased permissions. Check the recordings before exporting.')
      return
    }
    wait(true)
    report('')
    const finish = () => {
      worker.current?.terminate()
      worker.current = null
      wait(false)
    }
    try {
      const { recipe, packed } = pack(session)
      const w = new MixWorker()
      worker.current = w
      w.onmessage = ({ data }) => {
        if (data.error) report(data.error)
        else {
          const rendered = URL.createObjectURL(new Blob([data.wav], { type: 'audio/wav' }))
          listen(rendered)
          if (purchased) {
            const a = document.createElement('a')
            a.href = rendered
            a.download = 'Supervisor mix.wav'
            a.click()
          }
        }
        finish()
      }
      w.onerror = () => {
        report('Could not load the local renderer.')
        finish()
      }
      w.postMessage({ recipe, packed, module: await loadWasmModule() }, [recipe.buffer, packed.buffer])
    } catch {
      report('Could not prepare the mix. Check the clip times.')
      finish()
    }
  }
  function save(key: 'recipe' | 'packed') {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([pack(session)[key]]))
    a.download = key === 'recipe' ? 'recipe.bin' : 'sources.bin'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  }
  function repeat(clip: Placement, layer: boolean) {
    const next = layer ? { ...clip, track: tracks.length } : { ...clip, start: clip.start + clip.to - clip.from }

    update(
      { ...session, tracks: layer ? [...tracks, channel()] : tracks, clips: [...clips, next] },
      layer ? selected : clips.length,
    )
  }
  const invalid =
    frames > limits.frames ||
    clips.some((c) => (c.fadeIn ?? 0) + (c.fadeOut ?? 0) >= c.to - c.from || c.to > sources[c.source]!.frames)
  const shop = market?.(
    session,
    (source) => add([source]),
    invalid,
    replace,
    update,
    project,
    url,
    project.newProject,
    (seconds) => setCue({ seconds }),
    picture,
  )
  useEffect(() => {
    if (Supervisor || !active || project.open || shop?.panelOpen) audio.current?.pause()
  }, [Supervisor, active, project.open, shop?.panelOpen])
  const disabled = busy || shop?.busy || !project.ready || project.working
  const length = Math.max(1, frames, picture?.frames ?? 0)
  const emptyMix = !tracks.length
  const starting = emptyMix && !picture
  const current = clips[selected]
  const after = current ? current.start + current.to - current.from : 0
  const paste =
    current &&
    copied &&
    sources[current.source] === copied.source &&
    clips.length < limits.clips &&
    after + copied.clip.to - copied.clip.from <= limits.frames
      ? () =>
          update(
            { ...session, clips: [...clips, { ...copied.clip, track: current.track, start: after }] },
            clips.length,
          )
      : undefined
  const imports = (
    <div className={starting ? 'ar-import start-actions' : 'ar-import'}>
      {shop?.browse}
      <label className={'ar-file ' + (emptyMix && !shop ? primary : secondary)}>
        <IconUpload size={16} />
        Add WAV files or video
        <input
          type="file"
          accept=".wav,.mp4,.webm,.mov,.m4v"
          multiple
          onChange={(e) => {
            importFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </label>
    </div>
  )
  return (
    <>
      {active && Supervisor && shop && !shop.screen && <Supervisor offers={shop.offers} review={shop.review} controls={controls} project={project} disabled={busy || !!shop?.busy || !!shop?.panelOpen} />}
      <div className={starting ? 'ar-start' : undefined} hidden={!!Supervisor || !!shop?.screen}>
      <StudioHeading
        title="Studio"
        actions={
          <>
            {project.controls}
            {shop?.actions}
            {onBack && (
              <button className={secondary} onClick={onBack}>
                <IconArrowLeft size={15} />
                Back to recut
              </button>
            )}
          </>
        }
      >
        {starting && (
          <fieldset disabled={disabled} className="ar-project" aria-label="Current mix">
            {project.strip}
          </fieldset>
        )}
        {!emptyMix && (
          <p>
            {sources.length} {sources.length === 1 ? 'recording' : 'recordings'} · {clips.length}{' '}
            {clips.length === 1 ? 'clip' : 'clips'} · {seconds(frames).toFixed(2)} s
          </p>
        )}
      </StudioHeading>
      {project.warning}
      <fieldset
        disabled={disabled}
        className="arrange"
        data-drag={dragging}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          if (!disabled) drag(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) drag(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          drag(false)
          if (!disabled) importFiles(Array.from(e.dataTransfer.files))
        }}
      >
        <legend className="sr-only">
          Studio · {sources.length} {sources.length === 1 ? 'recording' : 'recordings'} · {clips.length}{' '}
          {clips.length === 1 ? 'clip' : 'clips'}
        </legend>
        {!starting && project.strip}
        {controls.message && <p className="sp-alert picture-status" role="status">{controls.message}</p>}
        {starting ? (
          <div className="session-start">
            <StartSignal scene="mix" />
            <h2>{dragging ? 'Drop files here' : shop ? 'Start a mix' : 'Drop your WAV files here'}</h2>
            <p>
              {shop
                ? 'License recordings from the catalog or drop your own files for a private draft.'
                : 'Arrange mono and stereo recordings together. Your files stay on this device.'}
            </p>
            {imports}
            <small>16-bit PCM WAV at 48 kHz · MP4 or WebM · Up to {seconds(limits.frames)} s</small>
            {error && <p className="sp-alert sp-alert-fail" role="alert">{error}</p>}
          </div>
        ) : (
          <div className="ar-board" ref={board}>
            <div className="ar-toolbar">
              {imports}
              <div className="ar-export">
                {!emptyMix && !url && (
                  <button className={shop?.checkout ? secondary : primary} disabled={invalid} onClick={render}>
                    {purchased ? 'Export WAV' : 'Render draft'}
                  </button>
                )}
                {!emptyMix && shop?.checkout}
              </div>
            </div>
            {(invalid || error) && (
              <p className="sp-alert sp-alert-fail" role="alert">
                {error || 'Set In before Out and keep the last clip within 120 seconds.'}
              </p>
            )}
            {picture && <Monitor key={picture.url} controls={controls} session={session} selected={selected}
              update={next => {
                if (next.tracks !== tracks) setSolo(-1)
                update(next)
              }} project={project.name} position={position} jump={jump} />}
            {typeof AudioContext === 'undefined' ? (
              <p className="ar-noaudio">
                Live monitoring is unavailable in this browser. Render a draft to play or download your mix.
              </p>
            ) : (
              <Transport
                session={session}
                cue={cue}
                video={video}
                picture={picture}
                clock={position}
                span={length}
                key={project.id}
                active={active && !Supervisor && !disabled && !invalid && !project.open && !shop?.panelOpen}
                board={board}
                solo={solo}
                selected={selected}
                zoom={zoom}
                setZoom={setZoom}
                snap={snap}
                setSnap={setSnap}
              />
            )}
            {url && (
              <div className="ar-player">
                <audio
                  ref={audio}
                  controls
                  src={url}
                  aria-label="Stereo draft"
                  onTimeUpdate={(e) =>
                    board.current?.style.setProperty(
                      '--position',
                      (100 * e.currentTarget.currentTime) / seconds(length) + '%',
                    )
                  }
                />
                <a className={primary} download={purchased ? 'Supervisor mix.wav' : 'draft.wav'} href={url}>
                  <IconDownload size={16} />
                  {purchased ? 'Download mix WAV' : 'Download draft WAV'}
                </a>
                <button className={secondary} onClick={() => save('recipe')}>
                  Save arrangement
                </button>
                <button className={secondary} onClick={() => save('packed')}>
                  Save original recordings · Keep private
                </button>
                {shop?.share}
              </div>
            )}
            <div className="ar-scroll">
              <div style={{ width: zoom * 100 + '%' }}>
                <div className="ar-scale" aria-hidden="true">
                  <span>Channels</span>
                  <div>
                    {[0, 1, 2, 3, 4].map((n) => (
                      <span key={n}>{Number(((seconds(length) * n) / 4).toFixed(2))} s</span>
                    ))}
                  </div>
                </div>
                {picture && <Filmstrip key={picture.url} picture={picture} span={length} jump={jump} />}
                {tracks.map((_, t) => (
                  <ArrangementLane
                    key={t}
                    session={session}
                    track={t}
                    markers={picture?.markers}
                    length={length}
                    copy={() => copy({ clip: current!, source: sources[current!.source]! })}
                    paste={paste}
                    solo={solo === t}
                    toggleSolo={() => setSolo(solo === t ? -1 : t)}
                    snap={snap}
                    repair={shop?.repair}
                    selected={selected}
                    select={select}
                    edit={edit}
                    remove={remove}
                    repeat={repeat}
                    busy={!!disabled}
                    change={(patch) =>
                      update({ ...session, tracks: tracks.map((a, i) => (i === t ? { ...a, ...patch } : a)) })
                    }
                  />
                ))}
              </div>
            </div>
            <div className="ar-foot">
              <span>Select a clip to edit it or drag it to change its start time.</span>
              <span className="sp-mono">
                {(size / 1048576).toFixed(1)} / {limits.bytes / 1048576} MiB
              </span>
            </div>
          </div>
        )}
        {busy && <p role="status">Processing audio…</p>}
        {!emptyMix && (
          <p className="ar-note">
            {purchased ? 'Keep your payment records separately. The WAV contains audio only.' : 'Draft WAVs contain no license or payment proof.'} Project backups include private audio.
          </p>
        )}
      </fieldset>
      </div>
      {shop?.screen}
      {shop?.dialogs}
    </>
  )
}
