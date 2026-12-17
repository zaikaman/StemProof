import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { Instrument, Fingerprint, IconChevronDown, IconSliders, SleevePrint, StatusBadge } from '@stemproof/ui'
import RenderWorker from '../audio/renderWorker?worker&inline'
import { unhex } from '../keys/keyfile'
import type { MonoSource } from '../media/import'
import { encodeRecipe, originalMix, type Arrangement } from '../orders/project'
import { createTimeline, type Render } from './store'
import { Track, parts, FrameInput } from './Track'
import { Transport } from './Transport'
import './timeline.css'

export function Studio({
  sources,
  orderId,
  credits,
  onChange,
}: {
  sources: MonoSource[]
  orderId: string
  credits: string[]
  onChange: (value: Arrangement) => void
}) {
  const [store] = useState(() => createTimeline(sources, originalMix(sources)))
  const state = useStore(store)
  const { recipe, render, revision } = state
  const [error, fail] = useState('')
  const [zoom, setZoom] = useState(1)
  const [message, report] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const root = useRef<HTMLElement>(null)
  const worker = useRef<Worker | null>(null)
  const locked = false
  useEffect(() => {
    try {
      const w = (worker.current = new RenderWorker())
      w.onmessage = ({ data }: { data: Render & { error?: string } }) => {
        if (data.revision !== store.getState().revision) return
        if (data.error) fail(data.error)
        else store.getState().accept(data)
      }
      w.onerror = () => fail('Audio worker stopped. Reopen this project to retry.')
      const copies = sources.map((s) => s.pcm.slice())
      w.postMessage(
        { sources: copies },
        copies.map((c) => c.buffer),
      )
    } catch {
      fail('Cannot start the audio worker. Reopen the studio in a supported browser.')
    }
    return () => {
      worker.current?.terminate()
      worker.current = null
    }
  }, [store])
  useEffect(() => {
    report('')
    onChange?.(recipe)
    const timer = setTimeout(() => {
      try {
        const hex = encodeRecipe(recipe.masterFrames, recipe.tracks, sources)
        worker.current?.postMessage({ revision, recipe: unhex(hex) })
      } catch {
        fail('Check the arrangement and reattach the original recordings.')
      }
    }, 35)
    return () => clearTimeout(timer)
  }, [recipe, revision])
  function save() {
    state.savePoint(recipe)
    report('Checkpoint set')
  }
  return (
    <section
      ref={root}
      className="fc-band mix"
      aria-label="Mix timeline"
      onKeyDown={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === 'z' &&
          !(e.target instanceof HTMLInputElement)
        ) {
          e.preventDefault()
          if (e.shiftKey) state.redo()
          else state.undo()
        }
      }}
    >
      <div className="section-top">
        <div className="project-identity">
          <SleevePrint id={orderId} />
          <div>
            <h2>Arrangement</h2>
            <p className="sp-field-hint">
              Trim each recording, then set when it enters the mix. Drag the waveform edges or enter seconds
              below.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="mix-line">
            <span>Zoom</span>
            <input
              type="range"
              min="1"
              max="4"
              value={zoom}
              onChange={(e) => setZoom(e.target.valueAsNumber)}
            />
            <span className="sp-mono">{zoom}×</span>
          </label>
          <StatusBadge tone="neutral">{'Preview only'}</StatusBadge>
        </div>
      </div>
      <div className="overflow-x-auto">
        <div style={{ width: zoom * 100 + '%' }}>
          <Transport store={store} locked={locked} root={root} />
          {sources.map((source, i) => (
            <Track
              key={source.digest}
              source={source}
              slot={i}
              store={store}
              locked={locked}
              flags={127}
              credit={credits?.[i] ?? ''}
            />
          ))}
        </div>
      </div>
      <div className="mix-line mt-3">
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          onClick={state.undo}
          disabled={!state.canUndo}
        >
          Undo
        </button>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          onClick={state.redo}
          disabled={!state.canRedo}
        >
          Redo
        </button>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          onClick={state.restore}
          disabled={!state.dirty}
        >
          {'Restore checkpoint'}
        </button>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          onClick={() => void save()}
          disabled={!state.dirty}
        >
          Set checkpoint
        </button>
        <span role="status">{state.dirty ? 'Changes since checkpoint' : message}</span>
      </div>
      {(state.error || error) && (
        <p className="sp-alert sp-alert-fail mt-2" role="alert">
          {state.error || error}
        </p>
      )}
      <div className="mix-advanced-bar mt-4">
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm sp-chevron-toggle"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((v) => !v)}
        >
          <IconSliders size={14} />
          Advanced timing and levels
          <IconChevronDown size={14} />
        </button>
        {render && (
          <span className="sp-field-hint sp-mono">
            SHA-256 {render.hash.slice(0, 10)}…{render.hash.slice(-8)} · {render.clipped} clipped
          </span>
        )}
      </div>
      <div className="sp-card mix-advanced-panel mt-3" hidden={!showAdvanced}>
        <div className="mix-advanced-head">
          <div>
            <strong>Precision frame &amp; gain matrix</strong>
            <p className="sp-field-hint">Sample-accurate 48 kHz frame positions and Q16 gain multipliers.</p>
          </div>
          <div className="mix-master-frame-box">
            <FrameInput
              name="Master frames"
              label="Master frames"
              value={recipe.masterFrames}
              disabled={locked}
              change={(n) => state.edit(0, n)}
            />
          </div>
        </div>
        <div className="overflow-x-auto mt-3">
          <table className="sp-table mix-matrix-table">
            <thead>
              <tr>
                <th>Part</th>
                <th>In frame</th>
                <th>Out frame</th>
                <th>Start frame</th>
                <th>Gain Q16</th>
              </tr>
            </thead>
            <tbody>
              {recipe.tracks.map((track, slot) => (
                <tr key={parts[slot]}>
                  <td>
                    <span className="flex items-center gap-2">
                      <Instrument index={slot} />
                      <strong>{parts[slot]}</strong>
                    </span>
                  </td>
                  {(['inFrame', 'outFrame', 'startFrame', 'gainQ16'] as const).map((key, i) => (
                    <td key={key}>
                      <FrameInput
                        hideLabel
                        name={parts[slot] + ' ' + ['in', 'out', 'start', 'gain Q16'][i]}
                        label={['In frame', 'Out frame', 'Start frame', 'Gain Q16'][i]!}
                        disabled={locked || !(127 & [4, 4, 8, 16][i]!)}
                        value={track[key]}
                        change={(n) => state.edit(slot, { [key]: n })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mix-hash mt-3 pt-3 border-t border-[var(--border-faint)]">
          <Fingerprint label="Preview session" value={orderId} />
          {render && (
            <p className="sp-field-hint">
              Master SHA-256 <code className="sp-mono break-all">{render.hash}</code> · {render.clipped}{' '}
              clipped frames
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
