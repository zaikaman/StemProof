import { Fades, FadeShape } from './Fades'
import { memo, useRef, useState, type CSSProperties } from 'react'
import { IconLayers, IconTrash } from '@stemproof/ui'
import { getLimits, type Recording, type Placement, type Session, type Channel } from '../audio/arrange'

export const seconds = (frames: number) => Number((frames / 48000).toFixed(6))
const displaySeconds = (frames: number) =>
  Number.isInteger(frames / 48) ? frames / 48000 : Number((frames / 48000).toFixed(2))
const peaks = new WeakMap<Recording, Int16Array>()
const block = 128

// Keep the envelope with the recording so layers and repeats share one PCM scan.
function envelope(source: Recording) {
  const stored = peaks.get(source)
  if (stored) return stored
  const { pcm, channels, frames } = source
  const levels = new Int16Array(Math.ceil(frames / block) * channels * 2)
  const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const v = samples.getInt16((i * channels + ch) * 2, true)
      const k = (Math.floor(i / block) * channels + ch) * 2
      if (v < levels[k]!) levels[k] = v
      if (v > levels[k + 1]!) levels[k + 1] = v
    }
  }
  peaks.set(source, levels)
  return levels
}

export const Waveform = memo(function Waveform({ source, from, to }: { source: Recording; from: number; to: number }) {
  const levels = envelope(source)
  const { channels } = source
  const width = Math.min(960, Math.max(1, Math.ceil((to - from) / block)))
  const paths = []
  for (let ch = 0; ch < channels; ch++) {
    const center = 50 + 100 * ch
    let path = ''
    for (let x = 0; x < width; x++) {
      let low = 0,
        high = 0
      const first = Math.floor((from + ((to - from) * x) / width) / block)
      const end = Math.ceil((from + ((to - from) * (x + 1)) / width) / block)
      for (let j = first; j < end; j++) {
        const pos = (j * channels + ch) * 2
        low = Math.min(low, levels[pos]!)
        high = Math.max(high, levels[pos + 1]!)
      }
      path += 'M' + x + ' ' + (center - 1 - Math.round(high / 700)) + 'V' + (center + 1 - Math.round(low / 700))
    }
    paths.push(<path key={ch} d={path} stroke="currentColor" strokeWidth="1.25" />)
  }
  return (
    <svg viewBox={'0 0 ' + width + ' ' + 100 * channels} preserveAspectRatio="none" aria-hidden="true">
      {paths}
    </svg>
  )
})

type Field = 'from' | 'to' | 'start'
type Props = {
  session: Session
  track: number
  length: number
  solo: boolean
  toggleSolo: () => void
  copy: () => void
  paste: (() => void) | undefined
  markers: { frame: number }[] | undefined
  snap: number
  repair: ((i: number) => React.ReactNode) | undefined
  selected: number
  select: (index: number) => void
  change: (patch: Partial<Channel>) => void
  edit: (index: number, patch: Partial<Placement>) => void
  repeat: (clip: Placement, layer: boolean) => void
  remove: (index: number) => void
  busy: boolean
}

function TimeField({
  label,
  frames,
  max,
  onEdit,
}: {
  label: string
  frames: number
  max: number
  onEdit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <label>
      {label} (s)
      <input
        className="sp-input sp-mono"
        type="number"
        step="any"
        min={0}
        max={seconds(max)}
        title={seconds(frames) + ' s'}
        value={draft ?? displaySeconds(frames)}
        onBlur={() => setDraft(undefined)}
        onChange={(e) => {
          setDraft(e.target.value)
          const raw = e.target.value.trim()
          if (raw === '') return
          const parsed = Number(raw)
          if (!Number.isFinite(parsed)) return
          onEdit(Math.min(max, Math.max(0, Math.round(parsed * 48000))))
        }}
      />
    </label>
  )
}

export function ArrangementLane({
  copy,
  paste,
  solo,
  toggleSolo,
  markers,
  snap,
  repair,
  session,
  track,
  length,
  selected,
  select,
  change,
  edit,
  repeat,
  remove,
  busy,
}: Props) {
  const limits = getLimits()
  const channel = session.tracks[track]!
  const clips = session.clips.map((clip, index) => ({ clip, index })).filter((x) => x.clip.track === track)
  const source = session.sources[clips[0]!.clip.source]!
  const [collapsed, fold] = useState(false)
  const flags = source.listing?.grant.allowedFlags ?? 1023
  const restrictions = (
    [
      [4, 'Trim'],
      [8, 'Offset'],
      [16, 'Gain and fades'],
      [32, 'Mute'],
      [256, 'Repeat or layer'],
      [512, 'Pan'],
    ] as const
  )
    .filter(([bit]) => !(flags & bit))
    .map(([, name]) => name)
  const chosen = clips.find((x) => x.index === selected)
  const [drag, move] = useState<{ index: number; start: number }>()
  const origin = useRef<number | null>(null)
  const ends: number[] = []
  const positions = [...clips]
    .sort((a, b) => a.clip.start - b.clip.start)
    .map((item) => {
      const { clip, index } = item
      const start = drag?.index === index ? drag.start : clip.start
      const size = Math.max(0, clip.to - clip.from)
      const row = ends.findIndex((end) => end <= start)
      const lane = row < 0 ? ends.length : row
      ends[lane] = start + size
      return { clip, index, start, size, lane, number: clips.indexOf(item) + 1 }
    })
  return (
    <section
      className="ar-channel"
      data-color={clips[0]!.clip.source % 5}
      data-muted={channel.mute}
      aria-label={'Channel ' + (track + 1)}
    >
      <div className="ar-strip" data-folded={collapsed}>
        <div className="ar-name">
          <strong title={source.name}>{channel.label || source.name}</strong>
          <span>
            {source.channels === 1 ? 'Mono' : 'Stereo'} · {source.listing?.artistName ?? 'Local'}
          </span>
        </div>
        <label className="ar-mute">
          <input type="checkbox" checked={channel.mute} onChange={() => change({ mute: !channel.mute })} />
          Mute
        </label>
        <label className="ar-slider">
          Gain <span>{Math.round((100 * channel.gain) / limits.unity)}%</span>
          <input
            type="range"
            className="ar-range-custom"
            min={0}
            max={limits.unity * 2}
            value={channel.gain}
            aria-valuetext={Math.round((100 * channel.gain) / limits.unity) + ' percent'}
            style={{ '--fill': (50 * channel.gain) / limits.unity + '%' } as CSSProperties}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
              e.preventDefault()
              const step = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : -1
              const percent = Math.round((100 * channel.gain) / limits.unity) + step
              change({ gain: Math.round((Math.max(0, Math.min(200, percent)) * limits.unity) / 100) })
            }}
            onChange={(e) => change({ gain: +e.target.value })}
          />
        </label>
        <label className="ar-slider">
          Pan{' '}
          <span>
            {channel.pan ? Math.round(Math.abs(channel.pan) / 100) + (channel.pan < 0 ? ' L' : ' R') : 'Center'}
          </span>
          <input
            type="range"
            className="ar-range-custom"
            min={-limits.pan}
            max={limits.pan}
            step="100"
            value={channel.pan}
            style={{ '--fill': 50 + (50 * channel.pan) / limits.pan + '%' } as CSSProperties}
            aria-valuetext={
              channel.pan
                ? Math.round(Math.abs(channel.pan) / 100) + (channel.pan < 0 ? ' left' : ' right')
                : 'Center'
            }
            onChange={(e) => change({ pan: +e.target.value })}
          />
        </label>
        <div className="ar-monitor">
          {typeof AudioContext !== 'undefined' && (
            <>
              <button aria-pressed={solo} onClick={toggleSolo}>
                Solo
              </button>
              <meter
                min={0}
                max={1}
                low={0.75}
                high={0.95}
                optimum={0.5}
                value={0}
                aria-label={source.name + ' level'}
              />
            </>
          )}
          <button aria-expanded={!collapsed} onClick={() => fold(!collapsed)}>
            {collapsed ? 'Expand' : 'Fold'}
          </button>
        </div>
        {restrictions.length > 0 && <small className="ar-restricted">Restricted · {restrictions.join(', ')}</small>}
      </div>
      <div className="ar-lane" style={{ '--lanes': ends.length } as CSSProperties}>
        {positions.map(({ clip, index, start, size, lane, number }) => (
          <button
            key={index}
            type="button"
            className="ar-clip"
            aria-pressed={index === selected}
            aria-label={
              (clip.label || source.name) + ', clip ' + number + ', starts at ' + seconds(start) + ' seconds'
            }
            title={'Clip ' + number + ' · ' + seconds(start) + ' s · Drag to move or select to edit'}
            style={{
              left: 'min(calc(100% - 4px), ' + (100 * start) / length + '%)',
              width: (100 * size) / length + '%',
              top: (100 * lane) / ends.length + '%',
            }}
            onClick={() => select(index)}
            onKeyDown={e=>{
              if(busy||e.altKey||e.metaKey||e.ctrlKey||!['ArrowLeft','ArrowRight'].includes(e.key)
                ||document.querySelector('dialog[open],[role=dialog]:not([hidden])'))return
              e.preventDefault()
              const delta=e.key==='ArrowLeft'?-snap:snap
              edit(index,{start:Math.max(0,Math.min(limits.frames-size,clip.start+delta))})
            }}
            onPointerDown={(e) => {
              if (busy || e.button !== 0 || !e.isPrimary) return
              e.currentTarget.setPointerCapture(e.pointerId)
              origin.current = e.clientX
            }}
            onPointerMove={(e) => {
              if (origin.current === null || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              const dx = e.clientX - origin.current
              if (!drag && Math.abs(dx) < 4) return
              const laneWidth = e.currentTarget.parentElement?.clientWidth ?? 0
              if (!Number.isFinite(laneWidth) || laneWidth <= 0 || !Number.isFinite(length) || length <= 0) return
              const offset = Math.round(((dx / laneWidth) * length) / snap) * snap
              const pos = Math.max(0, Math.min(limits.frames - size, clip.start + offset))
              const raw = clip.start + (dx * length) / laneWidth
              const radius = (8 * length) / laneWidth
              const hit = markers?.filter(m => m.frame <= limits.frames - size && (!m.frame || (flags & 8)) &&
                Math.abs(m.frame - raw) <= radius).sort((a,b) => Math.abs(a.frame-raw)-Math.abs(b.frame-raw))[0]
              move({ index, start: hit?.frame ?? pos })
            }}
            onPointerUp={() => {
              if (!busy && drag?.index === index) edit(index, { start: drag.start })
              origin.current = null
              move(undefined)
            }}
            onLostPointerCapture={() => {
              origin.current = null
              move(undefined)
            }}
          >
            <Waveform source={source} from={clip.from} to={clip.to} />
            {!!(clip.fadeIn || clip.fadeOut) && <FadeShape clip={clip} />}
            {drag?.index === index && <span>{seconds(start)} s</span>}
          </button>
        ))}
      </div>
      {chosen && (
        <div className="ar-edit">
          <strong title={source.name}>
            Clip {clips.indexOf(chosen) + 1}
            <span>{chosen.clip.label || source.name}</span>
          </strong>
          {(['start', 'from', 'to'] as Field[]).map((k) => (
            <TimeField
              key={selected + k}
              label={{ start: 'Start', from: 'In', to: 'Out' }[k]}
              frames={chosen.clip[k]}
              max={k === 'start' ? limits.frames : source.frames}
              onEdit={(n) => edit(selected, { [k]: n })}
            />
          ))}
          <div className="ar-commands">
            <button
              className="fc-btn fc-btn-sm fc-btn-secondary"
              disabled={
                session.clips.length >= limits.clips ||
                chosen.clip.from >= chosen.clip.to ||
                chosen.clip.start + 2 * (chosen.clip.to - chosen.clip.from) > limits.frames
              }
              onClick={() => repeat(chosen.clip, false)}
            >
              Repeat
            </button>
            <button
              className="fc-btn fc-btn-sm fc-btn-secondary"
              disabled={
                session.tracks.length >= limits.tracks ||
                session.clips.length >= limits.clips ||
                chosen.clip.from >= chosen.clip.to
              }
              onClick={() => repeat(chosen.clip, true)}
            >
              <IconLayers size={15} />
              Layer
            </button>
            <button className="fc-btn fc-btn-sm fc-btn-ghost" onClick={() => remove(selected)}>
              <IconTrash size={15} />
              Remove
            </button>
          </div>
          <div className="ar-edit-drawers">
            <Fades
              key={selected}
              clip={chosen.clip}
              allowed={!!(flags & 16)}
              change={(patch) => edit(selected, patch)}
            />
            <details className="ar-clip-tools">
              <summary>
                <span>Clip tools · {source.name}</span>
              </summary>
              <div className="ar-import">
                <label>
                  Channel name
                  <input
                    className="sp-input"
                    maxLength={80}
                    placeholder={source.name}
                    value={channel.label ?? ''}
                    onChange={(e) => change({ label: e.target.value })}
                  />
                </label>
                <label>
                  Clip name
                  <input
                    className="sp-input"
                    maxLength={80}
                    placeholder={source.name}
                    value={chosen.clip.label ?? ''}
                    onChange={(e) => edit(selected, { label: e.target.value })}
                  />
                </label>
                <button className="fc-btn fc-btn-sm fc-btn-secondary" onClick={copy}>
                  Copy clip
                </button>
                <button className="fc-btn fc-btn-sm fc-btn-secondary" disabled={!paste} onClick={paste}>
                  Paste after clip
                </button>
              </div>
            </details>
          </div>
          {repair?.(chosen.clip.source)}
        </div>
      )}
    </section>
  )
}
