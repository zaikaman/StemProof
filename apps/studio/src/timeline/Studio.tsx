import { useEffect, useMemo, useRef, useState } from 'react'
import { DeliveryPanel } from '../export/DeliveryPanel'
import { useStore } from 'zustand'
import { Fingerprint, IconChevronDown, IconSliders, IconUpload, Instrument, SleevePrint, StatusBadge } from '@stemproof/ui'
import RenderWorker from '../audio/renderWorker?worker&inline'
import { unhex } from '../keys/keyfile'
import type { MonoSource } from '../media/import'
import { attachGrant, loadGrants } from '../media/sourceStore'
import { db, type OrderRecord } from '../orders/db'
import { formatXlm } from '../orders/money'
import { encodeRecipe, originalMix, type Arrangement } from '../orders/project'
import { verifyReceipt } from '../receipts/verify'
import type { TrustBundle } from '../trust/PolicyEnroll'
import { decodeOriginal, type License } from './commands'
import { draftSession } from './save'
import { createTimeline, type Render } from './store'
import { Track, parts, FrameInput } from './Track'
import { Transport } from './Transport'
import './timeline.css'

export type PurchaseSession = { order: OrderRecord; proof: Uint8Array; trust: TrustBundle }
type Props = {
  profile: string
  orderId: string
  sources: MonoSource[]
  edition?: string | undefined
  paid?: PurchaseSession
  initial?: Arrangement | null
  onSave?: () => Promise<void>
  onChange?: (value: Arrangement) => void
}

export function PurchasedStudio({ order, trust, edition }: { order: OrderRecord; trust: TrustBundle; edition?: string | undefined }) {
  const [paid, set] = useState<PurchaseSession>()
  const [files, update] = useState<(MonoSource | null)[]>([])
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  useEffect(() => {
    let closed = false
    async function load() {
      if (!order.txHash) throw Error()
      const saved = await db.proofs.get([order.profile, order.txHash])
      if (!saved) throw Error()
      verifyReceipt(order, order.txHash, saved.bundle, trust.bytes, trust.validators)
      const values = await loadGrants(order)
      if (!closed) {
        set({ order, proof: saved.bundle, trust })
        update(values)
      }
    }
    void load().catch(() => {
      if (!closed) fail('Cannot verify this purchase. Reopen the order and check its evidence.')
    })
    return () => {
      closed = true
    }
  }, [order, trust])
  const sources = files.filter((v): v is MonoSource => !!v)
  if (paid?.order === order && paid.trust === trust && sources.length === 3)
    return <Studio profile={order.profile} orderId={order.purchase.orderId} sources={sources} paid={paid} edition={edition} />
  return (
    <section className="fc-band">
      <h2>{paid ? 'Restore recordings' : 'Checking purchase'}</h2>
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail">
          {error}
        </p>
      )}
      {paid && (
        <p className="section-lead">
          Choose the original WAV for each missing part. Only matching audio can be attached.
        </p>
      )}
      {files.map(
        (file, i) =>
          !file && (
            <div key={i} className="mix-line mt-3">
              <label className="fc-btn fc-btn-secondary">
                <IconUpload size={14} />
                Attach {parts[i]}
                <input
                  type="file"
                  accept=".wav"
                  disabled={busy}
                  aria-label={'Attach ' + parts[i]}
                  className="sr-only-file"
                  onChange={(e) => {
                    const selected = e.target.files?.[0]
                    e.target.value = ''
                    if (!selected) return
                    fail('')
                    wait(true)
                    void attachGrant(order, i, selected)
                      .then((s) => update((prev) => prev.map((v, j) => (j === i ? s : v))))
                      .catch((e) =>
                        fail(
                          e instanceof Error ? e.message : 'Cannot save this recording. Check local storage.',
                        ),
                      )
                      .finally(() => wait(false))
                  }}
                />
              </label>
              <Fingerprint label={parts[i] + ' source'} value={order.purchase.items[i]!.source} />
            </div>
          ),
      )}
    </section>
  )
}

export function Studio(props: Props) {
  const { profile, orderId, sources, paid, initial } = props
  const [ready, set] = useState<{
    initial: Arrangement
    session: ReturnType<typeof draftSession>
    license: License | undefined
  }>()
  const [warning, warn] = useState('')
  useEffect(() => {
    let closed = false
    const terms = paid?.order.privateTerms
    const fixed = terms?.[0]?.initialRecipe
    const license = terms
      ? { flags: terms.map((t) => t.flags), fixed: fixed ? decodeOriginal(fixed) : null }
      : undefined
    const session = draftSession(profile, orderId, sources, license)
    const fallback = license?.fixed ?? initial ?? originalMix(sources)
    void session
      .load()
      .catch(() => {
        if (!closed)
          warn(
            'Saved arrangement unavailable. Check the recordings and permissions before saving a replacement.',
          )
      })
      .then((value) => {
        if (!closed) set({ session, license, initial: !paid && initial ? initial : (value ?? fallback) })
      })
    return () => {
      closed = true
    }
  }, [orderId, profile])
  return (
    <>
      {warning && <p role="alert">{warning}</p>}
      {ready && <Timeline {...props} {...ready} />}
    </>
  )
}

function Timeline({
  edition,
  sources,
  orderId,
  initial,
  license,
  session,
  paid,
  onSave,
  onChange,
}: Props & { initial: Arrangement; license: License | undefined; session: ReturnType<typeof draftSession> }) {
  const [store] = useState(() => createTimeline(sources, initial, license))
  const state = useStore(store)
  const { recipe, render, revision } = state
  const [error, fail] = useState('')
  const [zoom, setZoom] = useState(1)
  const [saving, setSaving] = useState(false)
  const [message, report] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const root = useRef<HTMLElement>(null)
  const worker = useRef<Worker | null>(null)
  const locked = !!license?.fixed
  const credits = useMemo(
    () =>
      paid?.order.purchase.items.map((item) => {
        const musician = paid.trust.policy.signers.find(
          (s) => s.role === 'musician' && s.publicKey === item.musician,
        )
        return (musician?.displayLabel || item.musician) + ' · ' + formatXlm(item.price) + ' XLM'
      }),
    [paid],
  )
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
  async function save() {
    try {
      setSaving(true)
      fail('')
      await session.save(recipe, onSave)
      state.savePoint(recipe)
      report('Arrangement saved')
    } catch (e) {
      fail(
        e instanceof Error && e.name === 'Error'
          ? e.message
          : 'Cannot save. Check local storage space and reopen the draft.',
      )
    } finally {
      setSaving(false)
    }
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
            <input type="range" min="1" max="4" value={zoom} onChange={(e) => setZoom(e.target.valueAsNumber)} />
            <span className="sp-mono">{zoom}×</span>
          </label>
          <StatusBadge tone={paid ? 'pass' : 'neutral'}>
            {paid ? 'Verified purchase' : 'Preview only'}
          </StatusBadge>
        </div>
      </div>
      {locked && (
        <p className="sp-alert sp-alert-info mt-3">
          This original is fixed. To change it, start a new project and collect new consents.
        </p>
      )}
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
              flags={license?.flags[i] ?? 127}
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
          {onChange ? 'Restore checkpoint' : 'Restore saved'}
        </button>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          onClick={() => void save()}
          disabled={saving || locked || (!!paid && !state.dirty)}
        >
          Save arrangement
        </button>
        <span role="status">{state.dirty ? (onChange ? 'Changes since checkpoint' : 'Unsaved edits') : message}</span>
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
                          disabled={locked || !((license?.flags[slot] ?? 127) & [4, 4, 8, 16][i]!)}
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
            <Fingerprint label="Arrangement order" value={orderId} />
            {render && (
              <p className="sp-field-hint">
                Master SHA-256 <code className="sp-mono break-all">{render.hash}</code> · {render.clipped}{' '}
                clipped frames
              </p>
            )}
          </div>
        </div>
      {paid && <DeliveryPanel edition={edition} paid={paid} sources={sources} store={store} />}
    </section>
  )
}
