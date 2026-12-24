import { limits } from '../../../packages/protocolLimits.ts'
import { useState } from 'react'
import { IconChevronDown, IconShieldCheck, StatusBadge } from '@stemproof/ui'
import { loadWasmModule } from '@stemproof/wasm-source'
import { initSync, verifyDecision } from '@stemproof/generated/stemproof.js'
import type { Event } from '@stemproof/ui'
export type Outcome = {
  event: Event
  browser: string
  service: string
  audio: string
  decidedAt: string
  keyId: string
}
function badgeTone(value: string): 'pass' | 'fail' | 'unknown' {
  if (value === 'pass') return 'pass'
  if (value === 'fail') return 'fail'
  return 'unknown'
}
export function Approval({ onResult }: { onResult: (value: Outcome | undefined) => void }) {
  const [result, update] = useState<Outcome>()
  function show(value: Outcome | undefined) {
    update(value)
    onResult(value)
  }
  const [error, fail] = useState('')
  const [busy, set] = useState(false)
  return (
    <details className="sp-evidence vt-strip">
      <summary>
        <IconShieldCheck size={15} className="vt-row-icon" />
        <span>Check a review decision offline</span>
        <IconChevronDown size={15} className="vt-chevron" />
      </summary>
      <div className="vt-body">
        <p>
          Use service keys from an independent source. This checks a saved choice. Identity, later decisions and
          licensing require separate evidence.
        </p>
        <form
          onChange={() => {
            show(undefined)
            fail('')
          }}
          onSubmit={async (e) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            const read = async (name: string, max: number) => {
              const f = form.get(name) as File
              if (f.size > max) throw Error()
              return new Uint8Array(await f.arrayBuffer())
            }
            set(true)
            show(undefined)
            fail('')
            try {
              initSync({ module: await loadWasmModule() })
              const wav = await read('audio', 25000000)
              show(
                JSON.parse(
                  verifyDecision(
                    await read('receipt', limits.record),
                    await read('keys', limits.record),
                    wav.length ? wav : undefined,
                  ),
                ),
              )
            } catch {
              fail('Cannot read this receipt or key list. Check the original JSON and file sizes.')
            } finally {
              set(false)
            }
          }}
        >
          <fieldset disabled={busy} className="vt-file-grid">
            <label className="vt-file-card">
              Signed JSON
              <input className="sp-input" type="file" required name="receipt" />
            </label>
            <label className="vt-file-card">
              Trusted service keys (JSON)
              <input className="sp-input" type="file" name="keys" />
            </label>
            <label className="vt-file-card">
              Reviewed WAV
              <input className="sp-input" type="file" name="audio" />
            </label>
            <button className="fc-btn fc-btn-primary fc-btn-sm">Check decision</button>
          </fieldset>
        </form>
        {error && <p role="alert" className="sp-alert sp-alert-fail" style={{ margin: 0 }}>{error}</p>}
        {result && (
          <div role="status" className="vt-result-card">
            <div className="vt-badge-row">
              <StatusBadge tone={badgeTone(result.browser)}>Browser · {result.browser}</StatusBadge>
              <StatusBadge tone={badgeTone(result.service)}>Service · {result.service}</StatusBadge>
              <StatusBadge tone={badgeTone(result.audio)}>Preview · {result.audio}</StatusBadge>
            </div>
            <strong>
              Browser signature · {result.browser} / Service signature · {result.service} / Preview · {result.audio}
            </strong>
            <p>
              Recorded claim · V{result.event.versionNumber} · {result.event.label} · {result.event.decision} ·{' '}
              {result.decidedAt} · {result.event.authorName} (self-reported)
            </p>
            {result.service === 'unknown' && (
              <p>Ask the trust administrator for the service key list in effect at the time.</p>
            )}
            {result.audio === 'unknown' && <p>Supply the exact listening copy from the producer.</p>}
            {result.audio === 'fail' && <p>These bytes differ. Ask for the reviewed preview.</p>}
            <details>
              <summary>Version, campaign and signer details</summary>
              <p>
                Review {result.event.reviewId} / Version {result.event.versionId}
              </p>
              <p>
                Campaign label · {result.event.campaignLabel} / ID · {result.event.campaignId ?? 'Unavailable'}
              </p>
              <p>Preview SHA-256 · {result.event.previewHash}</p>
              <p>Licensed edition · {result.event.editionDigest ?? 'No linked edition'}</p>
              <p>Service key · {result.keyId}</p>
              <p>Browser key · {result.event.browserKey}</p>
            </details>
          </div>
        )}
      </div>
    </details>
  )
}
