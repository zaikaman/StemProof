import { useEffect, useRef, useState } from 'react'
import { IconArrowLeft, IconDownload, IconUpload, StudioHeading } from '@stemproof/ui'
import { ArrangementLane, seconds } from './timeline/ArrangementLane'
import { ReelDeck } from './timeline/ReelDeck'
import { channel, duration, importRecording, getLimits, pack, type Recording, type Placement, type Session } from './audio/arrange'
import MixWorker from './audio/arrangeWorker?worker&inline'
import { loadWasmModule } from '@stemproof/wasm-source'
import './arrangement.css'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'
const empty: Session = {sources: [], tracks: [], clips: []}

type Props = {
  active: boolean
  onBack?: () => void
  market?: (session: Session, add: (r: Recording) => Promise<void>, invalid: boolean) => {
    actions: React.ReactNode
    browse: React.ReactNode
    checkout: React.ReactNode
    dialogs: React.ReactNode
    busy: boolean
    panelOpen: boolean
  }
}

export default function Arrangement({active, onBack, market}: Props) {
  const [selected, select] = useState(0)
  const [dragging, drag] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const limits = getLimits()
  const [session, set] = useState(empty)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [url, listen] = useState('')
  const worker = useRef<Worker | null>(null)
  const { sources, tracks, clips } = session
  const frames = duration(session)
  const size = sources.reduce((sum, s) => sum + s.pcm.length, 0)
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  useEffect(() => () => worker.current?.terminate(), [])
  function update(next: Session) {
    board.current?.style.removeProperty('--position')
    listen('')
    report('')
    set(next)
  }
  async function add(files: (File|Recording)[]) {
    if (!files.length) return
    wait(true)
    try {
      const next = {sources:[...sources], tracks:[...tracks], clips:[...clips]}
      let total = size
      for (const file of files) {
        if (next.sources.length >= limits.sources || next.tracks.length >= limits.tracks || next.clips.length >= limits.clips) throw Error('This selection exceeds the session limits.')
        const source = file instanceof File ? await importRecording(file) : file
        if (next.sources.some(s => s.id === source.id)) throw Error('This recording is already in the mix. Use Repeat to place another clip.')
        total += source.pcm.length
        if (total > limits.bytes) throw Error('The combined recordings exceed 128 MiB. Choose shorter files.')
        next.clips.push({source: next.sources.length, track: next.tracks.length, from: 0, to: source.frames, start: 0})
        next.sources.push(source)
        next.tracks.push(channel())
      }
      if (!clips.length) select(0)
      update(next)
    } catch (e) {
      if (!(files[0] instanceof File)) throw e
      report(e instanceof Error ? e.message : 'Could not open these files.')
    }
    finally { wait(false) }
  }
  function remove(index: number) {
    const keep = clips.filter((_, i) => index !== i)
    const used = sources.filter((_, i) => keep.some(c => c.source === i))
    const active = tracks.filter((_, i) => keep.some(c => c.track === i))
    select(Math.max(0, Math.min(index, keep.length-1)))
    update({ sources: used, tracks: active, clips: keep.map(c => ({...c, source: used.indexOf(sources[c.source]!), track: active.indexOf(tracks[c.track]!)})) })
  }
  function edit(index: number, patch: Partial<Placement>) {
    update({...session, clips: clips.map((c, i) => index === i ? {...c, ...patch} : c)})
  }
  async function render() {
    wait(true)
    report('')
    const finish = () => { worker.current?.terminate(); worker.current = null; wait(false) }
    try {
      const {recipe,packed} = pack(session)
      const w = new MixWorker()
      worker.current = w
      w.onmessage = ({ data }) => {
        if (data.error) report(data.error)
        else listen(URL.createObjectURL(new Blob([data.wav], {type:'audio/wav'})))
        finish()
      }
      w.onerror = () => { report('Could not load the local renderer.'); finish() }
      w.postMessage({recipe,packed,module:await loadWasmModule()},[recipe.buffer,packed.buffer])
    } catch { report('Could not prepare the mix. Check the clip times.'); finish() }
  }
  function save(key: 'recipe'|'packed') {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([pack(session)[key]]))
    a.download = key === 'recipe' ? 'recipe.bin' : 'sources.bin'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  }
  function repeat(clip: Placement, layer: boolean) {
    const next = layer ? {...clip, track: tracks.length} : {...clip, start:clip.start+clip.to-clip.from}
    if (!layer) select(clips.length)
    update({...session, tracks: layer ? [...tracks, channel()] : tracks, clips: [...clips, next]})
  }
  const invalid = frames > limits.frames || clips.some(c => c.from >= c.to || c.to > sources[c.source]!.frames)
  const shop = market?.(session, source => add([source]), invalid)
  useEffect(() => {
    if (!active || shop?.panelOpen) audio.current?.pause()
  }, [active, shop?.panelOpen])
  const disabled = busy || shop?.busy
  const length = Math.max(1, frames)
  const emptyMix = !tracks.length
  const imports = <div className="ar-import">
    {shop?.browse}
    <label className={'ar-file ' + (emptyMix && !shop ? primary : secondary)}>
      <IconUpload size={16}/>Add WAV files
      <input type="file" accept=".wav" multiple onChange={e => {
        void add(Array.from(e.target.files ?? []))
        e.target.value = ''
      }} />
    </label>
  </div>
  return <>
    <StudioHeading title="Multitrack mix" actions={<>
      {shop?.actions}
      {onBack ? <button className={secondary} onClick={onBack}><IconArrowLeft size={15}/>Back to recut</button>
        : <a href="#studio" className={secondary}><IconArrowLeft size={15}/>Licensing studio</a>}
    </>}>
      {!emptyMix && <p>{sources.length} {sources.length===1?'recording':'recordings'} · {clips.length} {clips.length===1?'clip':'clips'} · {seconds(frames)} s</p>}
    </StudioHeading>
    <fieldset disabled={disabled} className="arrange" data-drag={dragging}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        if (!disabled) drag(true)
      }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) drag(false) }}
      onDrop={e => {
        e.preventDefault()
        drag(false)
        if (!disabled) void add(Array.from(e.dataTransfer.files))
      }}>
      <legend className="sr-only">Multitrack editor · {sources.length} recordings · {clips.length} clips</legend>
      {emptyMix ? <div className="ar-welcome">
        <ReelDeck />
        <div>
          <h2>{shop ? 'Start a mix' : 'Drop your WAV files here'}</h2>
          <p>{shop ? 'Choose catalog recordings to license a mix, or drop WAV files here for a private draft.' :
            'Arrange mono and stereo recordings together. Your files stay on this device.'}</p>
          {imports}
          <small>16-bit PCM WAV · 48 kHz · Up to {seconds(limits.frames)} s</small>
        </div>
      </div> : <div className="ar-board" ref={board}>
        <div className="ar-toolbar">
          {imports}
          <div className="ar-export">
            {!url && <button className={shop?.checkout ? secondary : primary} disabled={invalid} onClick={render}>Render draft</button>}
            {shop?.checkout}
          </div>
        </div>
        {(invalid || error) && <p className="sp-alert sp-alert-fail" role="alert">{error || 'Set In before Out and keep the last clip within 120 seconds.'}</p>}
        {url && <div className="ar-player">
          <audio ref={audio} controls src={url} aria-label="Stereo draft"
            onTimeUpdate={e => board.current?.style.setProperty('--position', 100*e.currentTarget.currentTime/seconds(length)+'%')} />
          <a className={primary} download="draft.wav" href={url}><IconDownload size={16}/>Download WAV</a>
          <button className={secondary} onClick={() => save('recipe')}>Save recipe</button>
          <button className={secondary} onClick={() => save('packed')}>Save private sources</button>
        </div>}
        <div className="ar-scale" aria-hidden="true">
          <span>Channels</span>
          <div>{[0,1,2,3,4].map(n => <span key={n}>{Number((seconds(length)*n/4).toFixed(2))} s</span>)}</div>
        </div>
        {tracks.map((_,t) => <ArrangementLane key={t} session={session} track={t} length={length}
          selected={selected} select={select} edit={edit} remove={remove} repeat={repeat} busy={!!disabled}
          change={patch => update({...session,tracks:tracks.map((a,i) => i===t ? {...a,...patch} : a)})} />)}
        <div className="ar-foot">
          <span>Select a clip to edit it or drag it to change its start time.</span>
          <span className="sp-mono">{(size/1048576).toFixed(1)} / {limits.bytes/1048576} MiB</span>
        </div>
      </div>}
      {busy && <p role="status">Processing audio…</p>}
      {emptyMix && error && <p className="sp-alert sp-alert-fail" role="alert">{error}</p>}
      {!emptyMix && <p className="ar-note">Draft WAVs contain no license or payment proof. Save your files before leaving.</p>}
    </fieldset>
    {shop?.dialogs}
  </>
}
