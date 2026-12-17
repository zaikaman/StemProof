import { useEffect, useState } from 'react'
import {
  changes,
  type Change,
  type DeliveryFile,
  StudioHeading,
  Fingerprint,
  LoadingNote,
  WaveformSkeleton,
  formatUtcSeconds,
  openEditor,
  reviewKit,
} from '@stemproof/ui'
import { useSession } from './session'
import { TrustDetailsBar, TrustToolbar } from './TrustInputs'
import { usePlayer } from './Player'
import { Findings, StatusWord } from './Findings'
import { Payments } from './Payments'
import { Agreements } from './Agreements'
import { ReportActions } from './ReportActions'

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function Feedback({ delivery }: { delivery: DeliveryFile }) {
  const [notice, set] = useState('')
  const [busy, wait] = useState(false)
  return (
    <form
      className="flex flex-wrap gap-3 items-end"
      onSubmit={async (e) => {
        e.preventDefault()
        const request = new FormData(e.currentTarget).get('request') as Change
        wait(true)
        set('')
        try {
          await delivery.request(request)
          set('Requested · ' + changes[request] + '. The license is unchanged.')
        } catch {
          set('Could not send the request. Check your connection and reopen the delivery in Team.')
        } finally {
          wait(false)
        }
      }}
    >
      <label className="sp-field">
        Change needed
        <select className="sp-select" name="request" required>
          {Object.entries(changes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button disabled={busy} className="fc-btn fc-btn-secondary">
        Request revision
      </button>
      <p role="status">{notice}</p>
    </form>
  )
}

export function Delivery({ delivery }: { delivery: DeliveryFile }) {
  const session = useSession()
  const [approved, approve] = useState<number>()
  const [error, fail] = useState('')
  const sidecar = delivery.kind === 'backup'
  useEffect(() => {
    if (!sidecar) session.select('wav-a', delivery.file)
  }, [delivery])
  const { brief, policy, validators, 'wav-a': wav, 'backup-a': backup } = session.files
  const state = session.reviews.a
  const result = state && 'result' in state ? state.result : undefined
  const player = usePlayer(result)
  const report = result?.report
  const context = report?.context
  const wrongFormat =
    delivery.kind === 'listening' &&
    !!result?.audio &&
    delivery.file.size !== 44 + result.audio.master.byteLength
  const conflict = wrongFormat || (!!context?.editionDigest && context.editionDigest !== delivery.edition)
  const verified = !conflict && context?.editionDigest === delivery.edition && report?.overall === 'pass'
  const accepted = verified && approved === session.run.current
  const missing = report?.findings.some((f) => f.reason === 'EVIDENCE_MISSING')
  const name = delivery.edition.slice(0, 16)
  const clean = delivery.kind === 'listening'
  const original = result?.manifest?.edition.recipe.slice(2, 4) === '00'
  async function exportKit() {
    const run = session.run.current
    fail('')
    if (!accepted || !policy || !validators) return
    try {
      const data = reviewKit(
        new Uint8Array(await policy.arrayBuffer()),
        new Uint8Array(await validators.arrayBuffer()),
      )
      if (session.run.current === run) save(new Blob([data]), 'review-' + name + '.spteam')
    } catch {
      fail('Could not read the review files. Choose them again.')
    }
  }
  return (
    <main className="viewer fc-frame">
      <StudioHeading
        title={delivery.project}
        actions={
          <a href="#team" className="sp-link-btn">
            Back to Team
          </a>
        }
      >
        <p>Hosted until {new Date(delivery.expires).toLocaleString()}</p>
      </StudioHeading>
      <section className="fc-band">
        <dl className="delivery-parties">
          <div>
            <dt>Sender</dt>
            <dd>{delivery.producer}</dd>
          </div>
          <div>
            <dt>Client</dt>
            <dd>{delivery.client}</dd>
          </div>
        </dl>
        {delivery.parent && (
          <p>
            Original reported by sender <Fingerprint label="Parent edition" value={delivery.parent} />
          </p>
        )}
        <div className="fc-console mt-4">
          <div className="review-first">
            <h3>1. Producer’s mix</h3>
            <span>
              {sidecar ? 'Evidence backup' : clean ? 'Listening WAV' : 'Private WAV'} ·{' '}
              <Fingerprint label="Shared edition" value={delivery.edition} />
            </span>
          </div>
          <div className="console-toolbar">
            {delivery.kind !== 'private' && (
              <label className="sp-field">
                {sidecar ? 'Choose the matching listening WAV' : 'Add the matching evidence backup'}
                <input
                  className="sp-input"
                  type="file"
                  accept={sidecar ? '.wav' : '.stpf'}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    if (sidecar)
                      session.replace({ ...session.files, 'wav-a': file, 'backup-a': delivery.file })
                    else session.select('backup-a', file)
                  }}
                />
              </label>
            )}
            <p className="room-note">Use your own brief and independently authenticated review files.</p>
            <TrustToolbar session={session} deliveryScope={delivery.scope} />
            <TrustDetailsBar session={session} />
          </div>
          {state && 'loading' in state && (
            <div className="console-player">
              <LoadingNote label="Checking the signed edition and payment…" />
              <WaveformSkeleton label="" dark />
            </div>
          )}
          {state && 'error' in state && (
            <p role="alert" className="mx-[18px] my-3 sp-alert sp-alert-fail">
              {state.error}
            </p>
          )}
          {result && report && context && (
            <div className="console-player">
              <div className="console-verdict-row" role="status">
                <StatusWord status={conflict ? 'fail' : report.overall} />
                {conflict
                  ? 'Different edition or package contents. Ask for the correct delivery.'
                  : verified
                    ? 'This mix matches your campaign brief.'
                    : report.overall === 'fail'
                      ? 'Conflicting evidence. Check the brief and files before use.'
                      : missing
                        ? 'Missing evidence. This listening copy alone cannot prove a license.'
                        : 'More evidence needed. Check the independent review files.'}
              </div>
              {player.controls}
              {clean &&
                missing &&
                !backup &&
                result.audio &&
                !result.manifest &&
                delivery.file.size === 44 + result.audio.master.byteLength && (
                  <div>
                    <button
                      className="fc-btn fc-btn-secondary"
                      onClick={() => save(delivery.file, delivery.file.name)}
                    >
                      Download listening WAV
                    </button>
                    <p className="sp-field-hint mt-2">
                      Audio only. This copy cannot establish which purchase applies.
                    </p>
                  </div>
                )}
              {verified && result.manifest && (
                <p>
                  {original ? 'Original mix' : 'Editor-signed recut'} · Advertising ·{' '}
                  {result.manifest.privateTerms.every((t) => t.flags & 64)
                    ? 'Recuts require the authorized editor.'
                    : 'Fixed original only. A new cut needs new approvals.'}
                  {!clean && ' Keep recordings and agreements private to the named recipient.'}
                </p>
              )}
              {verified && (
                <p>
                  Purchased {formatUtcSeconds(context.purchasedAt)} · Use {formatUtcSeconds(context.useAt)}
                </p>
              )}
              {verified && (
                <label className="consent-check">
                  <input
                    type="checkbox"
                    checked={accepted}
                    onChange={(e) => approve(e.target.checked ? session.run.current : undefined)}
                  />
                  I approve this brief, recipient and use date for this review.
                </label>
              )}
              {accepted && wav && brief && policy && validators && (
                <>
                  <div className="flex flex-wrap items-center gap-2 my-3">
                    <button
                      className="fc-btn fc-btn-primary"
                      onClick={() => save(delivery.file, delivery.file.name)}
                    >
                      Download {sidecar ? 'backup' : delivery.kind + ' WAV'}
                    </button>
                    <a
                      className="fc-btn fc-btn-secondary"
                      download="verifier.html"
                      href="/downloads/verifier.html"
                    >
                      Offline verifier
                    </a>
                    <a className="sp-link-btn" download="SHA256SUMS" href="/downloads/SHA256SUMS">
                      Checksums
                    </a>
                    <button className="fc-btn fc-btn-secondary" onClick={() => void exportKit()}>
                      Save review kit
                    </button>
                    <button
                      className="fc-btn fc-btn-secondary"
                      onClick={() => save(brief, 'brief-' + name + '.json')}
                    >
                      Save brief
                    </button>
                    {original && !clean && (
                      <button
                        className="fc-btn fc-btn-secondary"
                        onClick={() =>
                          openEditor({ wav, brief, policy, validators, ...(backup ? { backup } : {}) })
                        }
                      >
                        Check editing permissions in Editor
                      </button>
                    )}
                  </div>
                  <p className="room-note">
                    Open the WAV and any matching backup in your independently verified offline verifier.
                    Confirm the verifier checksum and review file fingerprints through an independent channel
                    before opening them. The kit contains only the policy and validators.
                  </p>
                  {error && (
                    <p role="alert" className="sp-alert sp-alert-fail mt-3">
                      {error}
                    </p>
                  )}
                </>
              )}
              {!conflict && (
                <ReportActions
                  key={session.run.current}
                  review={result}
                  slot="a"
                  run={session.run}
                  redacted={!accepted || clean}
                />
              )}
            </div>
          )}
        </div>
      </section>
      <section className="fc-band">
        <Feedback delivery={delivery} />
      </section>
      {result && report && (
        <section className="fc-band">
          <h2 className="text-xl font-semibold mb-3">Integrity, approvals and use</h2>
          <Findings report={report} />
          {accepted && !clean && <Agreements review={result} />}
          <h2 className="text-xl font-semibold my-3">Payment evidence</h2>
          <Payments review={result} />
        </section>
      )}
    </main>
  )
}
