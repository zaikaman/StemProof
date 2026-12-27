import { useEffect, useMemo, useState } from 'react'
import { Fingerprint, IconInfo, IconShieldCheck, StatusBadge } from '@stemproof/ui'
import { decodeMix, arrangeEdition, formats, lengths, type Format } from './editions'
import type { Delivery } from './arrangement'
import { RATE } from '../timeline/units'
import { PqKeyBadge } from './PqKeyStatus'
import './editions.css'

export function EditionPanel({ master, current, sign, restore }: {
  master: Delivery
  current: Delivery
  sign: (bytes: Uint8Array, format: Format) => void
  restore: () => void
}) {
  const [format, choose] = useState<Format>('bumper')
  const [start, from] = useState('0')
  const [end, to] = useState('1')
  const [selected, select] = useState<number[]>([])
  const [audio, listen] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([current.wav.slice()], { type: 'audio/wav' }))
    listen(url)
    return () => URL.revokeObjectURL(url)
  }, [current])
  const { saved } = master
  const candidate = useMemo(() => {
    try {
      const mix = { ...decodeMix(saved.recipe), frames: master.frames, sources: saved.ids }
      const bytes = arrangeEdition(mix, format, selected, parseFloat(start), parseFloat(end))
      const blockers = master.blocks(bytes)
      if (blockers.length) return { error: 'Restricted edits · ' + blockers.join(' / ') +
        '. Choose another edit or return to the mix and request new terms before licensing again.' }
      return { bytes }
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'This edit exceeds the arrangement limits. Simplify the mix.' }
    }
  }, [master, saved, format, selected, start, end])
  const timed = lengths[format] || format === 'clean'
  const isMaster = current === master
  const savedCuts = master.signedCuts()
  return (
    <section className="commercial-editions" aria-label="Commercial editions">
      <div className="ed-head">
        <div className="ed-title-group">
          <strong>{isMaster ? 'Original master' : current.edition}</strong>
          <span className="ed-duration">{Number((current.frames / RATE).toFixed(6))} s</span>
          <StatusBadge tone={isMaster ? 'pass' : 'info'}>
            {isMaster ? 'Master' : 'Derived edition'}
          </StatusBadge>
          <StatusBadge tone="neutral">{current.hybridSigned ? 'Ed25519 + ML-DSA-44' : 'Ed25519'}</StatusBadge>
          <PqKeyBadge owner={master.saved.account} compact roleLabel="Signing key" />
        </div>
        {!isMaster && (
          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={restore}>
            Show master
          </button>
        )}
      </div>

      <div className="ed-prints">
        <div className="ed-print-cell">
          <span className="ed-label">Audio</span>
          <Fingerprint label="Audio fingerprint" value={current.saved.masterDigest} />
        </div>
        <div className="ed-print-cell">
          <span className="ed-label">Edition</span>
          <Fingerprint label="Edition fingerprint" value={current.saved.editionDigest} />
        </div>
      </div>

      {savedCuts.length > 0 && (
        <div className="ed-saved-wrap">
          <span className="ed-label">Saved editions</span>
          <div className="ed-saved" aria-label="Saved editions" role="group">
            {savedCuts.map(cut => (
              <button
                key={cut.editionDigest}
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm ed-cut-btn"
                aria-pressed={current.saved.editionDigest === cut.editionDigest}
                disabled={current.saved.editionDigest === cut.editionDigest}
                onClick={() => sign(cut.recipe, cut.format)}
              >
                <span>{formats[cut.format]}</span>
                <code>{cut.editionDigest.slice(0, 8)}</code>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="ed-player">
        <audio controls preload="metadata" aria-label="Listen to selected edition" src={audio || undefined} />
      </div>

      <details className="ed-create">
        <summary>Create a commercial edition</summary>
        <div className="ed-create-body">
          <p className="ed-note">
            <IconInfo size={14} />
            <span>
              Each edit starts from the original master and uses the same purchase. Signed edits stay in this browser.
              Download each version and share it separately for approval.
            </span>
          </p>

          <div className="ed-controls">
            <label className="ed-field">
              <span>Format</span>
              <select className="sp-input" value={format} onChange={e => choose(e.target.value as Format)}>
                {Object.entries(formats).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
            {timed && (
              <label className="ed-field">
                <span>Start (s)</span>
                <input
                  className="sp-input ed-mono"
                  type="number"
                  min="0"
                  step="any"
                  value={start}
                  onChange={e => from(e.target.value)}
                />
              </label>
            )}
            {format === 'clean' && (
              <label className="ed-field">
                <span>End (s)</span>
                <input
                  className="sp-input ed-mono"
                  type="number"
                  min="0"
                  step="any"
                  value={end}
                  onChange={e => to(e.target.value)}
                />
              </label>
            )}
          </div>

          {(format === 'instrumental' || format === 'clean') && (
            <fieldset className="ed-fieldset">
              <legend>{format === 'clean' ? 'Silence in this interval' : 'Mute vocal recordings'}</legend>
              <div className="ed-tracks">
                {saved.ids.map((id, i) => (
                  <label className="ed-track-tile" key={id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(i)}
                      onChange={e => select(e.target.checked ? [...selected, i] : selected.filter(n => n !== i))}
                    />
                    <span>{saved.titles?.[i] || id}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {format === 'voiceover' && (
            <p className="ed-hint">Reduce all channel gains by half to leave room for speech.</p>
          )}
          {format === 'ending' && (
            <p className="ed-hint">Fade the clips in the last two seconds of the master. Longer fades stay intact.</p>
          )}

          <div className="ed-foot">
            <div className={candidate.error ? 'sp-alert sp-alert-fail ed-status' : 'ed-status ed-status-pass'} role="status">
              {!candidate.error && <IconShieldCheck size={14} />}
              <span>{candidate.error || 'Signed permissions allow this edit. No new payment.'}</span>
            </div>
            <button
              type="button"
              className="fc-btn fc-btn-primary fc-btn-sm"
              disabled={!candidate.bytes}
              onClick={() => candidate.bytes && sign(candidate.bytes, format)}
            >
              Sign and verify edition
            </button>
          </div>
        </div>
      </details>
    </section>
  )
}
