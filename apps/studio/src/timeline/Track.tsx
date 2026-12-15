import { useState } from 'react'
import { Instrument } from '@stemproof/ui'
import { useStore } from 'zustand'
import type { TimelineStore } from './store'
import type { MonoSource } from '../media/import'
import { percent } from './units'
import { Waveform } from './Waveform'

export function FrameInput({
  label,
  name,
  value,
  change,
  disabled = false,
}: {
  label: string
  name: string
  value: number
  change: (n: number) => void
  disabled?: boolean
}) {
  const [text, set] = useState<string>()
  return (
    <label className="sp-field">
      {label}
      <input
        aria-label={name}
        className="sp-input sp-input-mono"
        type="number"
        step="1"
        disabled={disabled}
        value={text ?? value}
        onChange={(e) => set(e.target.value)}
        onBlur={() => {
          if (text !== undefined && text.trim() && Number.isFinite(Number(text))) change(Number(text))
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
  credit: string
}
export function Track({ store, slot, source, flags, locked, credit }: Props) {
  const { recipe, edit, render } = useStore(store)
  const track = recipe.tracks[slot]!
  const part = parts[slot]!
  const signal = track.mute ? 'muted' : (render?.signals[slot] ?? 'rendering')
  const permitted = ['trim', 'offset', 'gain', 'mute'].filter((_, i) => flags & (4 << i))
  return (
    <section aria-label={part + ' track'} className="mix-track">
      <div className="mix-credit">
        <div className="mix-line">
          <Instrument index={slot} />
          <strong>{part}</strong>
          <span className="mix-signal">
            {credit ? 'Paid · ' : ''}
            {signal[0]?.toUpperCase()}
            {signal.slice(1)}
          </span>
        </div>
        {credit && <span>{credit}</span>}
        <small>
          {locked
            ? 'Fixed original'
            : credit
              ? permitted.length
                ? 'Allows ' + permitted.join(', ')
                : 'No edits'
              : source.file.name}
        </small>
      </div>
      <div>
        <Waveform
          pcm={source.pcm}
          track={track}
          frames={recipe.masterFrames}
          slot={slot}
          store={store}
          flags={locked ? 0 : flags}
        />
        <div className="mix-fields">
          {(['inFrame', 'outFrame', 'startFrame', 'gainQ16'] as const).map((key, i) => (
            <FrameInput
              key={key}
              name={part + ' ' + ['in', 'out', 'start', 'gain Q16'][i]}
              label={
                ['In', 'Out', 'Start', 'Gain Q16 · ' + Number(percent(track.gainQ16).toFixed(1)) + '%'][i]!
              }
              disabled={locked || !(flags & [4, 4, 8, 16][i]!)}
              value={track[key]}
              change={(n) => edit(slot, { [key]: n })}
            />
          ))}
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
            disabled={locked}
            aria-label={'Reset ' + part}
            onClick={() => edit(slot, 'reset')}
          >
            Reset
          </button>
        </div>
      </div>
    </section>
  )
}
