import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AppShell,
  IconAlert,
  IconCheck,
  IconCopy,
  IconDownload,
  IconFile,
  IconInfo,
  IconRefresh,
  IconShieldCheck,
  IconUpload,
  navigation,
  StatusBadge,
  StudioHeading,
  ViewTabs,
} from '@stemproof/ui'
import { loadComparisonCore, type ComparisonCore } from '@stemproof/demo-fixtures'
import { download } from './campaign'
import { useSession } from './session'
import { loadWasmModule } from '@stemproof/wasm-source'
import VectorWorker from './vectorWorker?worker'
import type { VectorName, VectorResult } from '../../../sdk'
import { Findings, StatusWord } from './Findings'
import { downloads } from './exampleDownloads'
import intake from '../../../sdk/intake.mjs?raw'
import browser from '../../../sdk/browser.ts?raw'
import receiver from '../../../sdk/receiver.mjs?raw'
import './developers.css'

const modes = [
  { id: 'demo', label: 'Testnet replay' },
  { id: 'files', label: 'Local files' },
] as const

const pickers = [
  ['wav-a', 'Master WAV', '.wav'],
  ['brief', 'Campaign brief', '.json'],
  ['policy', 'Trust policy', '.json'],
  ['validators', 'Validators', '.toml'],
  ['backup-a', 'Evidence backup (optional)', '.stpf'],
] as const

const cli = 'stemproof verify a.wav --brief a.json --policy policy.json --validators validators.toml --json'
const run = 'npm install ./verify.tgz\nnode intake.mjs a.wav a.json policy.json validators.toml'

const exitCodes = [
  { code: '0', tone: 'pass' as const, label: 'Pass', detail: 'Delivery verified against supplied brief and trust files' },
  { code: '1', tone: 'fail' as const, label: 'Fail', detail: 'Contradiction or malformed data' },
  { code: '2', tone: 'unknown' as const, label: 'Unknown', detail: 'Incomplete evidence' },
  { code: '3', tone: 'neutral' as const, label: 'Error', detail: 'Usage or I/O error' },
]

const webhookEvents = [
  { type: 'payment.confirmed', fields: ['orderId', 'txHash', 'ledger', 'totalStroops'] },
  { type: 'review.commented', fields: ['reviewId', 'versionId', 'commentId'] },
  { type: 'review.decided', fields: ['reviewId', 'versionId', 'status'] },
]

function Wave({ pcm }: { pcm: Int16Array }) {
  const path = useMemo(() => {
    const bars = 180
    let d = ''
    for (let i = 0; i < bars; i++) {
      let peak = 0
      for (let j = Math.floor((i * pcm.length) / bars); j < ((i + 1) * pcm.length) / bars; j++)
        peak = Math.max(peak, Math.abs(pcm[j]!))
      const height = Math.max(1, (peak / 32768) * 48)
      d += 'M' + (i * 3 + 1) + ' ' + (50 - height) + 'v' + height * 2
    }
    return d
  }, [pcm])
  return (
    <figure className="dev-wave-card">
      <svg viewBox="0 0 540 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={path} stroke="currentColor" strokeWidth="2" />
      </svg>
      <figcaption className="dev-wave-meta">
        <span>48 kHz stereo · {(pcm.length / 96000).toFixed(2)} s</span>
        <span>PCM16</span>
      </figcaption>
    </figure>
  )
}

function Code({
  text,
  label,
  downloadHref,
  downloadLabel,
}: {
  text: string
  label: string
  downloadHref?: string
  downloadLabel?: string
}) {
  const [status, setStatus] = useState<'Copy' | 'Copied' | 'Selected'>('Copy')
  const preRef = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (status === 'Copy') return
    const timer = setTimeout(() => setStatus('Copy'), 2600)
    return () => clearTimeout(timer)
  }, [status])
  return (
    <div className="dev-code">
      <div className="dev-code-head">
        <span className="dev-code-label">{label}</span>
        <div className="dev-code-actions">
          {downloadHref && downloadLabel && (
            <a className="fc-btn fc-btn-secondary fc-btn-sm dev-code-dl" href={downloadHref} download>
              <IconDownload size={13} />
              {downloadLabel}
            </a>
          )}
          <button
            type="button"
            aria-live="polite"
            className="fc-btn fc-btn-secondary fc-btn-sm dev-copy-btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text)
                setStatus('Copied')
              } catch {
                if (preRef.current) window.getSelection()?.selectAllChildren(preRef.current)
                setStatus('Selected')
              }
            }}
          >
            {status === 'Copied' ? <IconCheck size={13} /> : <IconCopy size={13} />}
            {status}
          </button>
        </div>
      </div>
      <pre ref={preRef} tabIndex={0}>
        {text}
      </pre>
    </div>
  )
}

const vectors = [
  ['grant', 'Hybrid grant', 'Local example. Both signatures and the wallet binding cover one recording.'],
  ['treasury', 'USDC treasury', 'Check the Testnet asset and the full treasury routing ID against the transfer.'],
  ['delegate', 'Delegated purchase', 'Check the campaign account and its delegate against the certified purchase.'],
  ['sealed', 'No view key', 'The encrypted payment alone cannot establish the amount.'],
  ['opened', 'Matching key', 'Use the public rehearsal key to check the encrypted amount.'],
  ['wrong-key', 'Wrong key', 'Change one byte of the rehearsal key and repeat the check.'],
  ['compliance', 'Matching brief', 'Check the redacted proof against the original brief commitment.'],
  ['wrong-brief', 'Wrong brief', 'Supply a different campaign commitment to the same proof.'],
] as const

function VectorLab() {
  const [selected, select] = useState<VectorName>('grant')
  const [result, update] = useState<VectorResult | 'error'>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const worker = new VectorWorker()
    let active = true
    const finish = (value: VectorResult | 'error') => {
      if (!active) return
      update(value)
      stop()
    }
    const timeout = setTimeout(() => finish('error'), 30000)
    function stop() {
      active = false
      clearTimeout(timeout)
      worker.terminate()
    }
    worker.onmessage = event => finish(event.data)
    worker.onerror = () => finish('error')
    void loadWasmModule().then(module => {
      if (active) worker.postMessage({ module, selected })
    }).catch(() => finish('error'))
    return stop
  }, [selected, attempt])
  return (
    <section className="dev-lab" aria-label="Version 4 test vectors">
      <div className="dev-lab-head">
        <h2>Version 4 test vectors</h2>
        <span className="dev-provenance">Local signatures and historical Testnet receipts</span>
      </div>
      <div className="dev-lab-grid">
        <div className="dev-input">
          <div className="dev-choice-grid">
            {vectors.map(([id, title]) => (
              <button type="button" key={id} className="dev-choice-btn" aria-pressed={selected === id}
                onClick={() => { update(undefined); select(id); retry(n => n + 1) }}>
                <span className="dev-choice-title">{title}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="dev-output">
          <p className="dev-note">{vectors.find(([id]) => id === selected)?.[2]}</p>
          <div role="status" className="dev-vector-result">
            {!result ? 'Checking evidence…' : result === 'error' ? 'Check stopped. Select the example again to retry.' : (
              <>
                <StatusWord status={result.overall} />
                {result.reasons.map(reason => <code key={reason}>{reason}</code>)}
              </>
            )}
          </div>
          <p className="dev-provenance">This checks one part of the evidence. Verify the WAV separately.</p>
          <code>node intake.mjs --vector {selected}</code>
        </div>
      </div>
    </section>
  )
}

function Playground() {
  const session = useSession()
  const [mode, setMode] = useState<'demo' | 'files'>('demo')
  const [example, setExample] = useState<ComparisonCore>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const [backupKey, resetBackup] = useState(0)

  useEffect(() => {
    if (mode !== 'demo' || !loadComparisonCore) return
    const controller = new AbortController()
    setError('')
    void loadComparisonCore(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setExample(data)
        session.replace({
          'wav-a': data['wav-a'],
          brief: data.brief,
          policy: data.policy,
          validators: data.validators,
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Example files unavailable. Check your connection and retry.')
      })
    return () => controller.abort()
  }, [mode, attempt])

  const state = session.reviews.a
  const result = state && 'result' in state ? state.result : undefined
  const report = result?.report
  const message = (mode === 'demo' && error) || session.error || (state && 'error' in state && state.error)
  const json = JSON.stringify(report, null, 2)
  const mismatch = report?.findings.some((f) => f.reason === 'CAMPAIGN_MISMATCH')

  return (
    <section className="dev-lab" aria-label="Verification playground">
      <div className="dev-lab-head">
        <div className="dev-lab-title">
          <h2>Verification playground</h2>
          <StatusBadge tone="neutral">Offline WASM</StatusBadge>
        </div>
        <ViewTabs
          label="Input source"
          views={modes}
          value={mode}
          panel="dev-inputs"
          onChange={(next) => {
            if (next === mode) return
            session.select()
            setExample(undefined)
            setMode(next)
          }}
        />
      </div>

      <div className="dev-lab-grid">
        <div className="dev-input" id="dev-inputs" role="tabpanel" aria-label="Verification inputs">
          {mode === 'demo' ? (
            <>
              <p className="dev-note">
                <IconInfo size={14} />
                <span>Two purchases share the same audio. Switch the brief to test which license covers the campaign.</span>
              </p>
              {example && (
                <>
                  <fieldset className="dev-choice-group">
                    <legend>Licensed WAV</legend>
                    <div className="dev-choice-grid">
                      {(['wav-a', 'wav-b'] as const).map((key, i) => (
                        <button
                          type="button"
                          key={key}
                          className="dev-choice-btn"
                          aria-pressed={session.files['wav-a'] === example[key]}
                          onClick={() => session.select('wav-a', example[key])}
                        >
                          <span className="dev-choice-title">{i ? 'Master B' : 'Master A'}</span>
                          <span className="dev-choice-sub">{i ? 'b.wav · Winter' : 'a.wav · Spring'}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <div className="dev-wave">{result?.audio && <Wave pcm={result.audio.master} />}</div>

                  <fieldset className="dev-choice-group">
                    <legend>Independent brief</legend>
                    <div className="dev-choice-grid">
                      {(['brief', 'alternate'] as const).map((key, i) => (
                        <button
                          type="button"
                          key={key}
                          className="dev-choice-btn"
                          aria-pressed={session.files.brief === example[key]}
                          onClick={() => session.select('brief', example[key])}
                        >
                          <span className="dev-choice-title">{i ? 'Northstar Winter' : 'Northstar Spring'}</span>
                          <span className="dev-choice-sub">{i ? 'b.json' : 'a.json'}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <p className="dev-provenance">Historical Stellar Testnet · Sample policy and validators</p>
                </>
              )}
            </>
          ) : (
            <>
              <p className="dev-note">
                <IconShieldCheck size={14} />
                <span>
                  Files stay on this device. Obtain the brief, policy and validators independently. Checks update as you
                  choose files.
                </span>
              </p>
              <div className="dev-file-list">
                {pickers.map(([key, label, accept]) => {
                  const disabled = key === 'backup-a' && !session.files['wav-a']
                  const selectedFile = session.files[key]
                  const invalid = key === 'wav-a' && Boolean(selectedFile) && /wav|riff/i.test(String(message || ''))
                  const inputId = 'dev-file-' + key
                  return (
                    <div
                      key={key === 'backup-a' ? key + backupKey : key}
                      className={
                        'dev-file-card' +
                        (invalid ? ' is-invalid' : selectedFile ? ' is-loaded' : '') +
                        (disabled ? ' is-disabled' : '')
                      }
                    >
                      <span className="dev-file-icon" aria-hidden="true">
                        {invalid ? <IconAlert size={14} /> : selectedFile ? <IconCheck size={14} /> : <IconUpload size={14} />}
                      </span>
                      <div className="dev-file-copy">
                        <label className="dev-file-label" htmlFor={inputId}>
                          {label}
                        </label>
                        <span className="dev-file-meta">{selectedFile ? selectedFile.name : accept}</span>
                      </div>
                      <input
                        id={inputId}
                        className="dev-file-input"
                        type="file"
                        accept={accept}
                        disabled={disabled}
                        onChange={(e) => {
                          if (key === 'wav-a') resetBackup((n) => n + 1)
                          session.select(key, e.target.files?.[0])
                        }}
                      />
                    </div>
                  )
                })}
              </div>
              {session.files['backup-a'] && (
                <div className="dev-file-actions">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => {
                      resetBackup((n) => n + 1)
                      session.select('backup-a')
                    }}
                  >
                    Remove backup
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="dev-output viewer">
          <div className="dev-line">
            <h2 role="status">
              {message ? (
                'Check stopped'
              ) : report ? (
                <>
                  License report <StatusWord status={report.overall} />
                </>
              ) : mode === 'files' && !session.files['wav-a'] ? (
                'Choose a WAV to begin'
              ) : (
                'Checking evidence…'
              )}
            </h2>
            {report && (
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => download(new Blob([json], { type: 'application/json' }), 'license-report.json')}
              >
                <IconDownload size={14} /> Save JSON
              </button>
            )}
          </div>

          {message && (
            <div className="sp-alert sp-alert-fail dev-alert">
              <span role="alert">{message}</span>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => (error && mode === 'demo' ? retry((n) => n + 1) : session.replace({ ...session.files }))}
              >
                <IconRefresh size={13} /> Retry
              </button>
            </div>
          )}

          {report && (
            <>
              {mismatch && (
                <div className="sp-alert sp-alert-fail dev-mismatch">
                  <IconAlert size={15} />
                  <span>The signed campaign differs from the brief. Hold this file for review.</span>
                </div>
              )}

              <dl className="dev-telemetry" aria-label="Report summary">
                <div className="dev-telemetry-cell">
                  <dt>Schema</dt>
                  <dd>{report.schema}</dd>
                </div>
                <div className="dev-telemetry-cell">
                  <dt>Ledger</dt>
                  <dd>{report.context.ledger ? '#' + report.context.ledger : 'Unavailable'}</dd>
                </div>
                <div className="dev-telemetry-cell">
                  <dt>Transfers</dt>
                  <dd>{report.context.transfers ? report.context.transfers.length + ' payees' : 'Unavailable'}</dd>
                </div>
                <div className="dev-telemetry-cell">
                  <dt>Evidence</dt>
                  <dd>{report.context.backupUsed ? 'Detached .stpf' : 'Embedded STPF'}</dd>
                </div>
              </dl>

              <Findings report={report} />

              <details className="dev-details dev-json-details">
                <summary>
                  <span className="dev-summary-head">
                    <span>Raw JSON</span>
                    <span className="dev-summary-tag">{report.schema}</span>
                  </span>
                </summary>
                <div className="dev-details-body">
                  <Code text={json} label="license-report.json" />
                </div>
              </details>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

export default function Developers() {
  return (
    <AppShell homeHref="#home" groups={navigation('developers')}>
      <main className="fc-frame dev">
        <StudioHeading
          title="Developers"
          actions={
            <>
              <a className="fc-btn fc-btn-secondary" href="./integrations/SHA256SUMS" download>
                <IconShieldCheck size={15} /> SDK checksum
              </a>
              <a className="fc-btn fc-btn-primary" href="./integrations/verify.tgz" download>
                <IconDownload size={16} /> Download SDK
              </a>
            </>
          }
        >
          <p className="section-lead">Check incoming WAVs against campaign briefs in your asset library.</p>
          <ul className="dev-cap-strip" aria-label="SDK capabilities">
            <li>@stemproof/verify</li>
            <li>Rust/WASM offline engine</li>
            <li>Node 24 &amp; browser worker</li>
            <li>Zero network calls</li>
          </ul>
        </StudioHeading>

        <section className="fc-band dev-band">
          <Playground />
          <VectorLab />
        </section>

        <section className="fc-band dev-band">
          <div className="dev-section-head">
            <h2>Integration guide</h2>
            <p className="dev-lead">
              Use Node 24 or a browser worker. Only accept a pass. Keep reports private and rerun verification on the
              original bytes before release.
            </p>
          </div>

          <div className="dev-invariants">
            <div className="dev-invariant-card">
              <span className="dev-invariant-label">Runtime</span>
              <strong>Node 24 or browser module worker</strong>
            </div>
            <div className="dev-invariant-card">
              <span className="dev-invariant-label">Gate rule</span>
              <strong>Release only on pass (exit 0)</strong>
            </div>
            <div className="dev-invariant-card">
              <span className="dev-invariant-label">Trust model</span>
              <strong>Supply independent brief, policy &amp; validators</strong>
            </div>
          </div>

          <Code
            text={run}
            label="Quickstart · Shell"
            downloadHref="./integrations/intake.mjs"
            downloadLabel="Download intake.mjs"
          />

          <div className="dev-asset-bar">
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="./integrations/intake.mjs" download>
              <IconDownload size={13} /> Download intake.mjs
            </a>
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="./integrations/verify.tgz" download>
              <IconFile size={13} /> Download verify.tgz
            </a>
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="./integrations/SHA256SUMS" download>
              <IconShieldCheck size={13} /> SDK checksum
            </a>
          </div>
        </section>

        <section className="fc-band dev-band dev-docs-band" aria-label="Reference and integration modules">
          <div className="dev-accordion-stack">
            <details className="dev-details">
              <summary>
                <span className="dev-summary-head">
                  <span>Download test fixtures</span>
                  <span className="dev-summary-tag">FIXTURES</span>
                </span>
              </summary>
              <div className="dev-details-body">
                <p className="dev-note">
                  <IconInfo size={14} />
                  <span>
                    Save Master A, Brief A, policy and validators in the same folder as <code>intake.mjs</code>.
                    Replace <code>a.json</code> with <code>b.json</code> to reproduce the mismatch.
                  </span>
                </p>
                <div className="dev-fixture-grid">
                  {Object.entries(downloads).map(([group, items]) => (
                    <div className="dev-fixture-card" key={group}>
                      <h3>{group}</h3>
                      <div className="dev-fixture-items">
                        {items.map(([name, path]) => {
                          const fileName = path.startsWith('receipts/')
                            ? 'proof-' + path.split('/')[1] + '.json'
                            : path.split('/').at(-1)!
                          return (
                            <a
                              key={path}
                              className="dev-fixture-link"
                              download={fileName}
                              href={'./examples/' + path}
                            >
                              <IconDownload size={13} />
                              <span className="dev-fixture-name">{name}</span>
                              <span className="dev-fixture-file">{fileName}</span>
                            </a>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="dev-asset-bar">
                  <a className="fc-btn fc-btn-secondary fc-btn-sm" href="./downloads/EXAMPLE-SHA256SUMS" download>
                    <IconShieldCheck size={13} /> Fixture checksums
                  </a>
                </div>
              </div>
            </details>

            <details className="dev-details">
              <summary>
                <span className="dev-summary-head">
                  <span>JavaScript · Automated asset intake</span>
                  <span className="dev-summary-tag">NODE.JS</span>
                </span>
              </summary>
              <div className="dev-details-body">
                <p className="dev-note">
                  <IconInfo size={14} />
                  <span>
                    <code>@stemproof/verify</code> runs offline. Pass the exact bytes as <code>Uint8Array</code> or{' '}
                    <code>Buffer</code>. Queue failures for correction and unknown results for evidence collection.
                  </span>
                </p>
                <Code
                  text={intake}
                  label="intake.mjs"
                  downloadHref="./integrations/intake.mjs"
                  downloadLabel="Download intake.mjs"
                />
              </div>
            </details>

            <details className="dev-details">
              <summary>
                <span className="dev-summary-head">
                  <span>TypeScript · Browser worker</span>
                  <span className="dev-summary-tag">BROWSER</span>
                </span>
              </summary>
              <div className="dev-details-body">
                <p className="dev-note">
                  <IconInfo size={14} />
                  <span>
                    Verification is synchronous. Run it in a module worker and allow WebAssembly in your content
                    security policy.
                  </span>
                </p>
                <Code
                  text={browser}
                  label="browser.ts"
                  downloadHref="./integrations/browser.ts"
                  downloadLabel="Download browser.ts"
                />
              </div>
            </details>

            <details className="dev-details">
              <summary>
                <span className="dev-summary-head">
                  <span>Command line</span>
                  <span className="dev-summary-tag">CLI</span>
                </span>
              </summary>
              <div className="dev-details-body">
                <div className="dev-spec-grid">
                  <div className="dev-spec-card">
                    <span className="dev-invariant-label">Windows</span>
                    <p>
                      Build the native CLI with <code>pnpm bindings</code> from the source repository. Put{' '}
                      <code>dist/stemproof.exe</code> on <code>PATH</code>.
                    </p>
                  </div>
                  <div className="dev-spec-card">
                    <span className="dev-invariant-label">Linux</span>
                    <p>
                      Run <code>cargo build --locked --release -p stemproof-cli</code> and invoke{' '}
                      <code>target/release/stemproof</code>.
                    </p>
                  </div>
                </div>
                <Code text={cli} label="stemproof verify" />
                <p className="dev-note">
                  <IconInfo size={14} />
                  <span>
                    Add <code>--backup a.stpf</code> for <code>stripped.wav</code>. Read JSON from stdout.
                  </span>
                </p>
                <div className="dev-exit-grid" role="list" aria-label="CLI exit codes">
                  {exitCodes.map((item) => (
                    <div className="dev-exit-card" role="listitem" key={item.code}>
                      <div className="dev-exit-head">
                        <code className="dev-exit-code">exit {item.code}</code>
                        <StatusBadge tone={item.tone}>{item.label}</StatusBadge>
                      </div>
                      <span>{item.detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            </details>

            <details className="dev-details">
              <summary>
                <span className="dev-summary-head">
                  <span>Evidence format and report fields</span>
                  <span className="dev-summary-tag">SCHEMA</span>
                </span>
              </summary>
              <div className="dev-details-body">
                <div className="dev-spec-grid">
                  <div className="dev-spec-card">
                    <span className="dev-invariant-label">Container &amp; backup</span>
                    <p>
                      Private stereo PCM16 WAVs can carry a RIFF <code>stpf</code> chunk. A listening copy needs its
                      matching <code>.stpf</code> backup containing recoverable recordings, a signed manifest and
                      Stellar proof. Keep it confidential. A matching backup cannot distinguish identical stripped
                      masters.
                    </p>
                  </div>
                  <div className="dev-spec-card">
                    <span className="dev-invariant-label">Binary layout &amp; trust inputs</span>
                    <p>
                      The SDK README documents the STPF v1 and v2 byte layouts. Supply independent brief JSON, policy
                      JSON and validators TOML.
                    </p>
                  </div>
                </div>

                <div className="dev-schema-card">
                  <div className="dev-schema-head">
                    <code>stemproof/review/1 · stemproof/review/2</code>
                    <span>Machine-readable report envelope</span>
                  </div>
                  <dl className="dev-spec-dl">
                    <dt>overall</dt>
                    <dd>
                      Top-level verdict: <code>pass</code>, <code>fail</code>, or <code>unknown</code>.
                    </dd>
                    <dt>findings</dt>
                    <dd>
                      Grouped by <code>check</code> and <code>target</code>, then branched on <code>status</code> and
                      machine <code>reason</code>.
                    </dd>
                    <dt>context</dt>
                    <dd>
                      Includes nullable transaction, ledger, campaign, transfer, and hybrid PQ metadata (
                      <code>pqAlgorithm</code>, <code>pqKeyIds</code>). Amounts use decimal stroop strings.
                    </dd>
                    <dt>hybrid PQ</dt>
                    <dd>
                      CAP-87 reports emit <code>PQ_MATCH</code>, <code>PQ_MISMATCH</code>, <code>PQ_KEY_UNBOUND</code>,
                      or <code>PQ_KEY_MISSING</code> when <code>ML-DSA-44</code> tables (<code>PQKG</code>/
                      <code>PQSG</code>) are present or required by policy.
                    </dd>
                  </dl>
                </div>

                <p className="dev-note">
                  <IconInfo size={14} />
                  <span>A pass covers the supplied evidence and intended use. It cannot establish copyright ownership.</span>
                </p>
              </div>
            </details>

            <details className="dev-details">
              <summary>
                <span className="dev-summary-head">
                  <span>Webhooks · Payments and client reviews</span>
                  <span className="dev-summary-tag">WEBHOOKS</span>
                </span>
              </summary>
              <div className="dev-details-body">
                <div className="dev-spec-grid">
                  <div className="dev-spec-card">
                    <code className="dev-env-var">STEMPROOF_WEBHOOK_URL</code>
                    <p>
                      Trusted HTTPS endpoint receiving activity across the deployment. Restart the workspace service
                      after updating.
                    </p>
                  </div>
                  <div className="dev-spec-card">
                    <code className="dev-env-var">STEMPROOF_WEBHOOK_SECRET</code>
                    <p>Random secret of at least 32 characters used to sign each request timestamp and raw body.</p>
                  </div>
                </div>

                <div className="dev-schema-card">
                  <div className="dev-schema-head">
                    <code>stemproof/event/1</code>
                    <span>
                      Envelope: <code>schema</code>, <code>id</code>, <code>createdAt</code>, <code>type</code>,{' '}
                      <code>data</code>
                    </span>
                  </div>
                  <div className="dev-event-list">
                    {webhookEvents.map((ev) => (
                      <div className="dev-event-row" key={ev.type}>
                        <code className="dev-event-type">{ev.type}</code>
                        <div className="dev-event-fields">
                          {ev.fields.map((field) => (
                            <code key={field}>{field}</code>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="dev-invariants">
                  <div className="dev-invariant-card">
                    <span className="dev-invariant-label">Authenticity</span>
                    <strong>Verify timestamp &amp; HMAC over raw bytes</strong>
                  </div>
                  <div className="dev-invariant-card">
                    <span className="dev-invariant-label">Idempotency</span>
                    <strong>Store each id once before returning 2xx</strong>
                  </div>
                  <div className="dev-invariant-card">
                    <span className="dev-invariant-label">Retries</span>
                    <strong>Up to 8 attempts · may repeat or reorder</strong>
                  </div>
                </div>

                <Code
                  text={receiver}
                  label="receiver.mjs"
                  downloadHref="./integrations/receiver.mjs"
                  downloadLabel="Download receiver.mjs"
                />
              </div>
            </details>
          </div>
        </section>
      </main>
    </AppShell>
  )
}
