import { readReviewKit, takeEditorFiles } from '@stemproof/ui'
import { useContext } from 'react'
import { ShareContext } from '../shareContext'
import { useEffect, useRef, useState } from 'react'
import {
  Fingerprint,
  MessageCopy,
  formatUtcSeconds,
  GridTick,
  IconFile,
  SoundField,
  StatusBadge,
} from '@stemproof/ui'
import { downloadBytes } from '../export/download'
import { duration } from '../timeline/units'
import { SIX_SECONDS } from './cut'
import { Selection } from './Selection'
import RecutWorker from './worker?worker&inline'
import type { Request, Response, Selection as Files } from './worker'

const progress = {
  open: 'Verifying audio, permissions and payment…',
  cut: 'Checking this selection…',
  sign: 'Signing and verifying both editions…',
}
const fields = [
  ['wav', 'Production WAV', '.wav', 'Private or stripped WAV · 40 MiB max'],
  ['backup', 'Evidence backup', '.stpf', 'Optional for a private WAV · 32 MiB max'],
  ['brief', 'Client brief', '.json', 'Campaign, recipient and use date'],
  ['policy', 'Trust policy', '.json', 'Independently reviewed signer roster'],
  ['validators', 'Validators', '.toml', 'Matching validator snapshot'],
] as const

export function RecutPanel({ active }: { active: boolean }) {
  const share = useContext(ShareContext)
  const [files, setFiles] = useState<Files>(() => takeEditorFiles() ?? {})
  const [original, setOriginal] = useState<Extract<Response, { action: 'opened' }>>()
  const [preview, setPreview] = useState<Extract<Response, { action: 'preview' }>>()
  const [saved, setSaved] = useState<Extract<Response, { action: 'saved' }>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<keyof typeof progress>()
  const [start, setStart] = useState(0)
  const worker = useRef<Worker | undefined>(undefined)
  const version = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const signing = busy === 'sign'
  function stop() {
    version.current++
    window.clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current = undefined
  }
  useEffect(() => stop, [])
  function clear() {
    stop()
    setOriginal(undefined)
    setPreview(undefined)
    setSaved(undefined)
    setBusy(undefined)
    setError('')
  }
  function request(message: Request) {
    const id = ++version.current
    setError('')
    const fail = () => {
      if (id !== version.current) return
      clear()
      setError('Offline worker stopped. Verify the files again in a supported browser.')
    }
    try {
      const task = (worker.current ??= new RecutWorker())
      task.onerror = fail
      task.onmessage = ({ data }: MessageEvent<{ id: number; result: Response }>) => {
        if (version.current !== data.id) return
        const result = data.result
        setBusy(undefined)
        if (result.action === 'error') setError(result.detail)
        if (result.action === 'opened') {
          setOriginal(result)
          if (result.blocked) setError(result.blocked)
          else if (result.recipe.masterFrames >= SIX_SECONDS) change(0)
          else setError('Choose an original that lasts at least six seconds.')
        }
        if (result.action === 'preview') setPreview(result)
        if (result.action === 'saved') setSaved(result)
      }
      task.postMessage({ id, request: message })
    } catch {
      fail()
    }
  }
  function change(frame: number) {
    version.current++
    window.clearTimeout(timer.current)
    setSaved(undefined)
    setPreview(undefined)
    setError('')
    if (
      !Number.isInteger(frame) ||
      frame < 0 ||
      (original && frame > original.recipe.masterFrames - SIX_SECONDS)
    ) {
      setBusy(undefined)
      setError('Choose a start time that leaves six seconds of audio.')
      return
    }
    setStart(frame)
    setBusy('cut')
    timer.current = window.setTimeout(() => request({ action: 'cut', start: frame }), 75)
  }
  function select(key: keyof Files, file?: File) {
    clear()
    const next = { ...files }
    if (key === 'wav') delete next.backup
    if (file) next[key] = file
    else delete next[key]
    setFiles(next)
  }
  const context = original?.context
  return (
    <>
      <section className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className="section-top">
          <div>
            <h2>Recut a licensed master</h2>
            <p className="section-lead">
              Keep six seconds of the original mix. Reuse its payment and sign a new edition.
            </p>
          </div>
          {original && (
            <button className="fc-btn fc-btn-secondary" disabled={signing} onClick={clear}>
              Change files
            </button>
          )}
        </div>
      </section>
      {!original && (
        <section className="fc-band">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              clear()
              setBusy('open')
              request({ action: 'open', files })
            }}
          >
            <fieldset className="fieldset-reset fc-console" disabled={!!busy}>
              <div className="console-footer-bar">
                <p className="sp-field-hint">
                  Get the original and any backup from the producer, the brief from the client and the review
                  kit or two separate files from your independent reviewer.
                </p>
                <label className="fc-btn fc-btn-secondary fc-btn-sm relative">
                  <input
                    type="file"
                    accept=".spteam"
                    className="sr-only-file"
                    aria-label="Review kit"
                    onChange={async (e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      clear()
                      const id = version.current
                      try {
                        const kit = await readReviewKit(file)
                        if (id === version.current) setFiles({ ...files, ...kit })
                      } catch {
                        if (id === version.current)
                          setError('Ask your independent reviewer for a valid setup file.')
                      }
                    }}
                  />
                  Open review kit
                </label>
              </div>
              <div className="trust-console-rows">
                {fields.map(([key, label, accept, hint]) => (
                  <div key={key} className="flex items-center border-b border-[var(--border-faint)]">
                    <label className="trust-console-row flex-1 min-w-0 focus-within:bg-[var(--accent-soft)]">
                      <span className="trust-file-meta">
                        <strong>{label}</strong>
                        <span>{files[key] ? <bdi>{files[key]!.name}</bdi> : hint}</span>
                      </span>
                      <input
                        type="file"
                        accept={accept}
                        className="sr-only-file"
                        aria-label={label}
                        onChange={(e) => {
                          select(key, e.target.files?.[0])
                          e.target.value = ''
                        }}
                      />
                      <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
                        <IconFile size={13} />
                        {files[key] ? 'Replace' : 'Browse'}
                      </span>
                    </label>
                    {key === 'backup' && files.backup && (
                      <button type="button" className="fc-btn fc-btn-ghost mr-2" onClick={() => select(key)}>
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="console-footer-bar">
                <span className="sp-field-hint">
                  The brief, policy and validator file can each be up to 128 KiB.
                </span>
                <button
                  type="submit"
                  className="fc-btn fc-btn-primary"
                  disabled={!files.wav || !files.brief || !files.policy || !files.validators}
                >
                  Verify original
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      {!original && !busy && !error && <SoundField scene="studio" />}
      {original && context && (
        <>
          <section className="fc-band">
            <div className="section-top">
              <h3 className="break-all">
                {files.wav?.name} · {duration(original.recipe.masterFrames)}
              </h3>
              <StatusBadge tone="pass">Verified original</StatusBadge>
            </div>
            {!original.blocked && (
              <p className="section-lead">
                All three musicians allow shorter versions. Only the authorized editor can sign the new mix.
                The original approvals and settlement cover the licensed use. The editor signs this cut
                separately.
              </p>
            )}
            <details className="mt-3">
              <summary>View verification details</summary>
              <p className="section-lead">
                {original.epoch} · Purchased {formatUtcSeconds(context.purchasedAt)} · Ledger {context.ledger}
              </p>
              <dl className="kv-grid mt-3">
                <dt>Original edition</dt>
                <dd>
                  <Fingerprint label="Original edition" value={context.editionDigest} />
                </dd>
                <dt>Transaction</dt>
                <dd>
                  <Fingerprint label="Transaction" value={context.txHash} />
                </dd>
                <dt>Campaign</dt>
                <dd>
                  <Fingerprint label="Campaign" value={context.campaignId} />
                </dd>
                <dt>Recipient</dt>
                <dd>
                  <Fingerprint label="Recipient" value={context.recipientId} />
                </dd>
                <dt>Use date</dt>
                <dd>{formatUtcSeconds(context.useAt)}</dd>
                <dt>Policy date</dt>
                <dd>{formatUtcSeconds(context.policyDate)}</dd>
              </dl>
            </details>
          </section>
          {!original.blocked && original.recipe.masterFrames >= SIX_SECONDS && (
            <Selection
              original={original}
              start={start}
              change={change}
              preview={preview}
              disabled={signing}
              active={active}
            />
          )}
          {preview && (
            <section className="fc-band">
              <h3>{saved ? 'Verified recut' : 'Sign this selection'}</h3>
              <details className="my-3">
                <summary>Edition and editor identifiers</summary>
                <dl className="kv-grid my-3">
                  <dt>Recut edition</dt>
                  <dd>
                    <Fingerprint label="Recut edition" value={preview.digest} />
                  </dd>
                  <dt>Editor</dt>
                  <dd>
                    <Fingerprint label="Editor" value={original.editor} />
                  </dd>
                </dl>
              </details>
              {saved ? (
                <>
                  <p className="section-lead">
                    Send the private WAV and backup only to the named recipient. Both contain the recordings
                    and agreements. The listening WAV contains audio only.
                  </p>
                  <div className="flex flex-wrap gap-2 mt-4">
                    {(['private', 'backup', 'listening'] as const).map((mode) => (
                      <button
                        key={mode}
                        className="fc-btn fc-btn-secondary"
                        onClick={() => {
                          try {
                            downloadBytes(preview.digest, mode, saved.outputs[mode])
                          } catch {
                            setError('Download unavailable. Check memory and try again.')
                          }
                        }}
                      >
                        Download {mode}
                        {mode !== 'backup' && ' WAV'}
                      </button>
                    ))}
                    {share &&
                      (['private', 'backup', 'listening'] as const).map((mode) => (
                        <button
                          key={'share-' + mode}
                          type="button"
                          className="sp-link-btn"
                          onClick={() =>
                            share({
                              kind: mode,
                              parent: context.editionDigest,
                              edition: preview.digest,
                              size: saved.outputs[mode].length,
                              recipientId: context.recipientId,
                              read: () => saved.outputs[mode],
                            })
                          }
                        >
                          Share {mode}
                        </button>
                      ))}
                  </div>
                </>
              ) : (
                active && (
                  <form
                    key={preview.digest}
                    onSubmit={(e) => {
                      e.preventDefault()
                      const form = new FormData(e.currentTarget)
                      const key = form.get('key')
                      const password = String(form.get('password') ?? '')
                      if (!(key instanceof File) || !key.size || !password || signing) return
                      e.currentTarget.reset()
                      setBusy('sign')
                      request({ action: 'sign', digest: preview.digest, key, password })
                    }}
                  >
                    <fieldset className="fieldset-reset grid-2" disabled={signing}>
                      <label className="sp-field">
                        Encrypted editor key
                        <input className="sp-input" type="file" accept=".json" name="key" required />
                      </label>
                      <label className="sp-field">
                        Passphrase
                        <input
                          className="sp-input"
                          type="password"
                          autoComplete="off"
                          name="password"
                          required
                        />
                      </label>
                    </fieldset>
                    <button className="fc-btn fc-btn-primary mt-3" disabled={signing}>
                      Sign recut
                    </button>
                  </form>
                )
              )}
            </section>
          )}
        </>
      )}
      {busy && (
        <p role="status" className="fc-band">
          {progress[busy]}
        </p>
      )}
      {error && (
        <div role="alert" className="sp-alert sp-alert-fail whitespace-pre-line break-words m-4">
          {/[A-Z]+_[A-Z]+/.test(error) ? (
            <>
              <p>
                {error.includes('CAMPAIGN_MISMATCH')
                  ? 'Ask the producer for the original licensed for this campaign.'
                  : error.includes('RECIPIENT_MISMATCH')
                    ? 'The client on the brief differs from the license. Confirm the intended client.'
                    : error.includes('OUT_OF_SCOPE')
                      ? 'Choose a use date within the license period.'
                      : error.includes('PERMISSION_DENIED')
                        ? 'A musician limited use to the original mix. Request permission for a shorter version.'
                        : 'This selection could not be verified. Check the original, brief and review files before editing.'}
              </p>
              {/PERMISSION_DENIED|OUT_OF_SCOPE|ARRANGEMENT_MISMATCH|CAMPAIGN_MISMATCH|RECIPIENT_MISMATCH/.test(
                error,
              ) && (
                <div>
                  <p>
                    Ask the producer to collect new quotes and approvals for the revised scope before
                    checkout.
                  </p>
                  <MessageCopy
                    label="Copy approval request"
                    text={
                      'Please review the client brief and collect new musician approvals for a six-second cut before checkout.' +
                      (context
                        ? ' Original edition ' +
                          context.editionDigest +
                          '. Transaction ' +
                          context.txHash +
                          '.'
                        : '')
                    }
                  />
                  <a className="sp-link-btn" href="#new">
                    Start a new approval round
                  </a>
                </div>
              )}
              <details className="mt-2">
                <summary>View detailed checks</summary>
                {error}
              </details>
            </>
          ) : (
            error
          )}
        </div>
      )}
    </>
  )
}
