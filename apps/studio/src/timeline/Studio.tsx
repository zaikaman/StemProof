import { memo, useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { IconSliders, Instrument, Fingerprint, ActionDialog } from '@stemproof/ui'
import { loadWasmModule } from '@stemproof/wasm-source'
import RenderWorker from '../audio/renderWorker?worker&inline'
import { unhex } from '../keys/keyfile'
import type { MonoSource } from '../media/import'
import { encodeRecipe, originalMix, type Arrangement } from '../orders/project'
import { createTimeline, type Render, type TimelineStore } from './store'
import { Track, parts, FrameInput } from './Track'
import { Transport } from './Transport'
import './timeline.css'

const PrecisionMatrix = memo(function PrecisionMatrix({
  store,
  orderId,
  locked,
}: {
  store: TimelineStore
  orderId: string
  locked: boolean
}) {
  const recipe = useStore(store, (s) => s.recipe)
  const render = useStore(store, (s) => s.render)
  const edit = useStore(store, (s) => s.edit)
  return (
    <>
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
            change={(n) => edit(0, n)}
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
                      name={parts[slot] + ' ' + ['in', 'out', 'start', 'gain Q16'][i]}
                      label={['In frame', 'Out frame', 'Start frame', 'Gain Q16'][i]!}
                      disabled={locked || !(127 & [4, 4, 8, 16][i]!)}
                      value={track[key]}
                      change={(n) => edit(slot, { [key]: n })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mix-hash mt-3 pt-3 border-t border-[var(--border-faint)]">
        <span>Preview session <Fingerprint label="Preview session" value={orderId} /></span>
        {render && (
          <>
            <span>Master SHA-256 <Fingerprint label="Master SHA-256" value={render.hash} /></span>
            <span className="sp-field-hint">{render.clipped} clipped frames</span>
          </>
        )}
      </div>
    </>
  )
})

export function Studio({
  sources,
  spindle,
  initialArrangement,
  orderId,
  credits,
  reviewing,
  projectsOpen,
  onChange,
}: {
  sources: MonoSource[]
  spindle: React.RefObject<HTMLDivElement | null>
  initialArrangement?: Arrangement
  orderId: string
  credits: React.ReactNode[]
  reviewing: boolean
  projectsOpen: boolean
  onChange: (value: Arrangement) => void
}) {
  const [store] = useState(() => createTimeline(sources, initialArrangement ?? originalMix(sources)))
  const recipe = useStore(store, (s) => s.recipe)
  const revision = useStore(store, (s) => s.revision)
  const render = useStore(store, (s) => s.render)
  const dirty = useStore(store, (s) => s.dirty)
  const canUndo = useStore(store, (s) => s.canUndo)
  const canRedo = useStore(store, (s) => s.canRedo)
  const storeError = useStore(store, (s) => s.error)
  const undo = useStore(store, (s) => s.undo)
  const redo = useStore(store, (s) => s.redo)
  const restore = useStore(store, (s) => s.restore)
  const savePoint = useStore(store, (s) => s.savePoint)
  const [error, fail] = useState('')
  const [zoom, setZoom] = useState(1)
  const [message, report] = useState('')
  const root = useRef<HTMLElement>(null)
  const worker = useRef<Worker | null>(null)
  const workerReady = useRef(false)
  const pendingRecipe = useRef<{ revision: number; recipe: Uint8Array<ArrayBuffer> } | null>(null)
  const locked = false
  useEffect(() => {
    let active = true
    try {
      const w = (worker.current = new RenderWorker())
      w.onmessage = ({ data }: { data: Render & { error?: string } }) => {
        if (data.revision !== store.getState().revision) return
        if (data.error) fail(data.error)
        else store.getState().accept(data)
      }
      w.onerror = () => fail('Audio worker stopped. Reopen this project to retry.')
      void loadWasmModule()
        .then((wasmModule) => {
          if (!active || worker.current !== w) return
          const copies = sources.map((s) => s.pcm.slice())
          w.postMessage(
            { wasmModule, sources: copies },
            copies.map((c) => c.buffer),
          )
          workerReady.current = true
          if (pendingRecipe.current) {
            const next = pendingRecipe.current
            pendingRecipe.current = null
            w.postMessage(next)
          }
        })
        .catch(() => {
          if (active) fail('Cannot start the audio worker. Reopen the studio in a supported browser.')
        })
    } catch {
      fail('Cannot start the audio worker. Reopen the studio in a supported browser.')
    }
    return () => {
      active = false
      workerReady.current = false
      pendingRecipe.current = null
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
        const payload = { revision, recipe: unhex(hex) }
        if (worker.current && workerReady.current) worker.current.postMessage(payload)
        else pendingRecipe.current = payload
      } catch {
        fail('Check the arrangement and reattach the original recordings.')
      }
    }, 35)
    return () => clearTimeout(timer)
  }, [recipe, revision])
  function save() {
    savePoint(recipe)
    report('Checkpoint set')
  }
  return (
    <section
      ref={root}
      className="fc-console mix"
      style={{ '--zoom': zoom } as React.CSSProperties}
      aria-label="Mix timeline"
      onKeyDown={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === 'z' &&
          !(e.target instanceof HTMLInputElement)
        ) {
          e.preventDefault()
          if (e.shiftKey) redo()
          else undo()
        }
      }}
    >
      <div className="section-top">
        <div className="mix-heading">
          <h2>Arrangement</h2>
          <span className="mix-preview">Audition Preview</span>
        </div>
        <div className="mix-tools">
          <label className="mix-zoom">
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
          <ActionDialog
            wide
            label="Mix tools"
            icon={<IconSliders size={15} />}
            title="History and precision"
            description="Set a checkpoint or edit the exact frames and levels."
          >
            <div className="mix-line mix-history">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={undo}
                disabled={!canUndo}
              >
                Undo
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={redo}
                disabled={!canRedo}
              >
                Redo
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={restore}
                disabled={!dirty}
              >
                {'Restore checkpoint'}
              </button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => void save()}
                disabled={!dirty}
              >
                Set checkpoint
              </button>
              <span role="status">{dirty ? 'Changes since checkpoint' : message}</span>
            </div>
            {(storeError || error) && (
              <p className="sp-alert sp-alert-fail mt-2" role="alert">
                {storeError || error}
              </p>
            )}
            <div className="mix-advanced-panel mt-3">
              <PrecisionMatrix store={store} orderId={orderId} locked={locked} />
            </div>
          </ActionDialog>
          {dirty && (
            <button type="button" className="fc-btn fc-btn-ghost fc-btn-sm" onClick={undo} disabled={!canUndo}>
              Undo edit
            </button>
          )}
        </div>
      </div>
      {!reviewing && <Transport suspended={projectsOpen} render={render} store={store} locked={locked} root={root} zoom={zoom} spindle={spindle} />}
      {sources.map((source, i) => (
        <Track
          key={i + ':' + source.digest}
          source={source}
          slot={i}
          store={store}
          locked={locked}
          flags={127}
          credit={credits[i]}
        />
      ))}
      {(storeError || error) && (
        <p className="sp-alert sp-alert-fail mt-2" role="alert">
          {storeError || error}
        </p>
      )}

    </section>
  )
}
