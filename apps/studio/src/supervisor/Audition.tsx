import { Waveform } from '../timeline/ArrangementLane'
import { duration, type Session } from '../audio/arrange'
import { RATE } from '../timeline/units'
import { licenseWindow, editRights } from '../catalog/arrangement'
import { scoreKey, scoreTempo } from '../catalog/compatibility'
import { assetSymbolFor, formatAssetWithSymbol } from '../orders/money'
import { IconClock } from '@stemproof/ui'
import { cost, operations, previewSeconds, type Specs } from './selection'

const button = 'fc-btn fc-btn-secondary fc-btn-sm'

const shortDate = (sec: string) => {
  const d = new Date(+sec * 1000)
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'Unknown'
}

export function Constraints({
  specs: s,
  date,
  set,
  setDate,
  retry,
  busy,
}: {
  specs: Specs
  date: string
  set: (s: Specs) => void
  setDate: (d: string) => void
  retry: () => void
  busy: boolean
}) {
  const asset = s.asset ?? null
  const maxLabel = asset ? 'Max test ' + asset : 'Max price'
  const maxSummary = s.maxXlm === null ? 'No maximum' : s.maxXlm + (asset ? ' ' + asset : '') + ' max'
  return (
    <details
      className="sv-details"
      onToggle={(e) => {
        if (e.currentTarget.open) e.currentTarget.scrollIntoView?.({ block: 'nearest' })
      }}
    >
      <summary>
        <span className="sv-summary-title">
          <span>Edit constraints</span>
          <span className="sv-summary-meta">
            {s.seconds === null ? previewSeconds + ' s preview' : s.seconds + ' s'} ·{' '}
            {s.minBpm === null && s.maxBpm === null ? 'Any tempo' : (s.minBpm ?? 'Any') + '–' + (s.maxBpm ?? 'any') + ' BPM'} ·{' '}
            {maxSummary}
            {s.reveal !== null ? ' · ' + (s.cueInstrument ?? 'Reveal') + ' at ' + s.reveal + ' s' : ''}
          </span>
        </span>
      </summary>
      <div className="sv-details-body">
        <div className="sv-constraints">
          {(
            [
              ['seconds', 'Duration (s)'],
              ['reveal', 'Reveal (s)'],
              ['cueInstrument', 'Reveal instrument'],
              ['minBpm', 'Min BPM'],
              ['maxBpm', 'Max BPM'],
              ['key', 'Required key'],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="sp-field">
              <span>{label}</span>
              <input
                className="sp-input"
                type={['key', 'cueInstrument'].includes(field) ? 'text' : 'number'}
                placeholder={field === 'seconds' ? String(previewSeconds) : undefined}
                value={s[field] ?? ''}
                onChange={(e) =>
                  set({
                    ...s,
                    [field]:
                      e.target.value === ''
                        ? null
                        : e.target.type === 'number'
                          ? e.target.valueAsNumber
                          : e.target.value,
                  })
                }
              />
            </label>
          ))}
          <label className="sp-field">
            <span>Currency</span>
            <select
              className="sp-input"
              value={asset ?? ''}
              onChange={(e) =>
                set({
                  ...s,
                  asset: e.target.value === 'XLM' || e.target.value === 'USDC' ? e.target.value : null,
                })
              }
            >
              <option value="">Any currency</option>
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
          </label>
          <label className="sp-field">
            <span>{maxLabel}</span>
            <input
              className="sp-input"
              type="text"
              value={s.maxXlm ?? ''}
              onChange={(e) =>
                set({
                  ...s,
                  maxXlm: e.target.value === '' ? null : e.target.value,
                })
              }
            />
          </label>
          <label className="sp-field">
            <span>Intended use (UTC)</span>
            <input
              className="sp-input"
              type="datetime-local"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          {(['instruments', 'preferences'] as const).map((k) => (
            <label key={k} className="sp-field">
              <span>{k === 'preferences' ? 'Preferences' : 'Required instruments'}</span>
              <input
                className="sp-input"
                value={s[k].join(',')}
                onChange={(e) => set({ ...s, [k]: e.target.value ? e.target.value.split(',') : [] })}
              />
            </label>
          ))}
          <div className="sv-constraints-foot">
            <div className="sv-checks">
              {operations.map((op, i) => (
                <label className="sv-check-tile" key={op}>
                  <input
                    type="checkbox"
                    checked={s.edits.includes(op)}
                    onChange={(e) =>
                      set({ ...s, edits: e.target.checked ? [...s.edits, op] : s.edits.filter((o) => o !== op) })
                    }
                  />
                  <span>{editRights[i]![1]}</span>
                </label>
              ))}
            </div>
            <button className={button} disabled={busy} onClick={retry}>
              Check catalog again
            </button>
          </div>
        </div>
      </div>
    </details>
  )
}

export function Lanes({
  session,
  account,
  replace,
  busy,
}: {
  session: Session
  account: string | undefined
  replace: (i: number) => void
  busy: boolean
}) {
  const end = duration(session)
  const first = session.sources[0]!.listing!
  const dates = licenseWindow(session.sources.map((s) => s.listing!))
  return (
    <div className="sv-lanes">
      <div className="sv-ruler">
        <span>0 s</span>
        <span>{Number((end / RATE / 2).toFixed(1))} s</span>
        <span>{Number((end / RATE).toFixed(1))} s</span>
      </div>
      {session.sources.map((source, i) => {
        const r = source.listing!
        const clips = session.clips.filter((c) => c.source === i)
        const blocked = editRights.filter(([bit]) => !(bit & r.grant.allowedFlags)).map(([, name]) => name)
        return (
          <div key={r.id} className="sv-track" data-color={i % 5}>
            <div className="sv-wave">
              {clips.map((c) => (
                <span
                  key={c.start}
                  style={{ left: (100 * c.start) / end + '%', width: (100 * (c.to - c.from)) / end + '%' }}
                >
                  <Waveform source={source} from={c.from} to={c.to} />
                </span>
              ))}
            </div>
            <div className="sv-track-head">
              <div className="sv-track-id">
                <strong>
                  {r.title} · {r.artistName}
                </strong>
                <div className="sv-track-meta">
                  <span>{clips[0]!.start / RATE}–{end / RATE} s</span>
                  <span>{r.bpm ?? 'Unknown'} BPM</span>
                  <span>{r.musicalKey || 'Unknown key'}</span>
                  <span>{formatAssetWithSymbol(cost(r, account), assetSymbolFor(r.grant))}</span>
                </div>
              </div>
              <button className={button} disabled={busy} onClick={() => replace(i)}>
                Replace recording<span className="sr-only"> {r.title}</span>
              </button>
            </div>
            <small className="sv-track-notes">
              {i
                ? scoreTempo(first.bpm, r.bpm).note + ' · ' + scoreKey(first.musicalKey, r.musicalKey).note
                : 'Catalog metadata'}{' '}
              · {blocked.length ? 'Restricted: ' + blocked.join(', ') : 'All listed edits allowed'}
            </small>
          </div>
        )
      })}
      <div className="sv-lanes-foot">
        <IconClock size={12} />
        <span>
          Common window · {shortDate(dates.validFrom)} until {shortDate(dates.validUntil)} (exclusive)
        </span>
      </div>
    </div>
  )
}
