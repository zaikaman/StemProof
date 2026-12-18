import { memo, useState } from 'react'
import { IconClock } from '@stemproof/ui'
import { useStore } from 'zustand'
import type { TimelineStore } from './store'
import type { MonoSource } from '../media/import'
import { percent, gain, RATE } from './units'
import { Waveform } from './Waveform'

export function FrameInput({
  label,
  name,
  value,
  change,
  disabled = false,
  seconds = false,
  hideLabel = false,
  inline = false,
}: {
  label: string
  name: string
  value: number
  change: (n: number) => void
  disabled?: boolean
  seconds?: boolean
  hideLabel?: boolean
  inline?: boolean
}) {
  const [text, set] = useState<string>()
  return (
    <label className={inline ? 'sp-field mix-pill-field' : 'sp-field'}>
      {!hideLabel && <span>{label}</span>}
      <input
        aria-label={name}
        className="sp-input sp-input-mono"
        type="number"
        step={seconds ? '0.001' : '1'}
        disabled={disabled}
        value={text ?? (seconds ? Number((value / RATE).toFixed(5)) : value)}
        onChange={(e) => set(e.target.value)}
        onBlur={() => {
          if (text !== undefined && text.trim() && Number.isFinite(Number(text)))
            change(seconds ? Math.round(Number(text) * RATE) : Number(text))
          set(undefined)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') set(undefined)
        }}
      />
    </label>
  )
}

export const parts = ['Drums', 'Bass', 'Keys']
type Props = {
  store: TimelineStore
  slot: number
  source: MonoSource
  flags: number
  locked: boolean
  credit: React.ReactNode
}
export const Track = memo(function Track({ store, slot, source, flags, locked, credit }: Props) {
  const track = useStore(store, (s) => s.recipe.tracks[slot]!)
  const masterFrames = useStore(store, (s) => s.recipe.masterFrames)
  const renderSignal = useStore(store, (s) => s.render?.signals[slot])
  const edit = useStore(store, (s) => s.edit)
  const [editing, expand] = useState(false)
  const part = parts[slot]!
  const signal = track.mute ? 'muted' : (renderSignal ?? 'rendering')
  return (
    <section aria-label={part + ' track'} className="mix-track" data-slot={slot}>
      <div className="mix-credit">
        <div className="mix-line">
          <strong>{part}</strong>
          <span className="mix-signal" data-signal={signal}>
            {signal[0]?.toUpperCase()}
            {signal.slice(1)}
          </span>
        </div>
        {credit}
      </div>
      <div className="mix-channel">
        <div className="mix-lane">
          <Waveform
            pcm={source.pcm}
            track={track}
            frames={masterFrames}
            slot={slot}
            store={store}
            flags={locked ? 0 : flags}
          />
        </div>
        <div className="mix-toolbar">
          <label className="mix-vol">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 7h3l5-4v14l-5-4H2Z" />
              <path d={track.mute || !track.gainQ16 ? 'm14 8 4 4m0-4-4 4' : 'M13 7q3 3 0 6m3-9q6 6 0 12'} />
            </svg>
            <input
              type="range"
              min="0"
              max="200"
              aria-label={part + ' volume percent'}
              disabled={locked || !(flags & 16)}
              value={percent(track.gainQ16)}
              style={{ '--fill': percent(track.gainQ16) / 2 + '%' } as React.CSSProperties}
              onPointerDown={e => {
                e.currentTarget.setPointerCapture(e.pointerId)
                store.getState().begin()
              }}
              onLostPointerCapture={() => store.getState().end()}
              onChange={(e) => edit(slot, { gainQ16: gain(e.target.valueAsNumber) })}
            />
            <span className="sp-mono">{Number(percent(track.gainQ16).toFixed(1))}%</span>
          </label>
          <div className="mix-track-btns">
            <button
              type="button"
              className="fc-btn fc-btn-sm fc-btn-secondary"
              disabled={locked || !(flags & 32)}
              aria-pressed={track.mute}
              aria-label={(track.mute ? 'Unmute ' : 'Mute ') + part.toLowerCase()}
              onClick={() => edit(slot, { mute: !track.mute })}
            >
              {track.mute ? 'Unmute' : 'Mute'}
            </button>
            <button
              type="button"
              className="fc-btn fc-btn-sm fc-btn-secondary"
              aria-expanded={editing}
              aria-label={'Edit ' + part + ' timing'}
              onClick={() => expand(!editing)}
            >
              <IconClock size={14} />{editing ? 'Done' : 'Timing'}
            </button>
          </div>
        </div>
        {editing && (
          <div className="mix-timing">
            <p className="sp-field-hint">
              Drag the waveform edges or enter trim points and start time in seconds.
            </p>
            <div className="mix-scrubber-pills">
              {(['inFrame', 'outFrame', 'startFrame'] as const).map((key, i) => (
                <FrameInput
                  key={key}
                  seconds
                  inline
                  name={part + ' ' + ['trim start', 'trim end', 'mix entrance'][i] + ' (seconds)'}
                  label={['In', 'Out', 'Start'][i]!}
                  disabled={locked || !(flags & [4, 4, 8][i]!)}
                  value={track[key]}
                  change={(n) => edit(slot, { [key]: n })}
                />
              ))}
            </div>
            <button
              type="button"
              className="fc-btn fc-btn-sm fc-btn-secondary"
              disabled={locked}
              aria-label={'Reset ' + part}
              onClick={() => edit(slot, 'reset')}
            >
              Reset
            </button>
          </div>
        )}
      </div>
    </section>
  )
})
