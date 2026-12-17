import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { readReviewKit, takeEditorFiles } from '@stemproof/ui'
import { useContext } from 'react'
import { ShareContext } from '../shareContext'
import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  Fingerprint,
  MessageCopy,
  formatUtcSeconds,
  IconArrowRight,
  IconExternalLink,
  IconFile,
  IconInfo,
  IconX,
  LoadingNote,
  Spinner,
  StudioHeading,
  StatusBadge,
  testnetTxUrl,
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

export function RecutPanel({
  active,
  onLoadExample,
  signWithWallet,
}: {
  signWithWallet?: (editor: string, digest: string) => Promise<string | undefined>
  active: boolean
  onLoadExample?: ((signal: AbortSignal) => Promise<Files>) | undefined
}) {
  const share = useContext(ShareContext)
  const [files, setFiles] = useState<Files>(() => takeEditorFiles() ?? {})
  const [original, setOriginal] = useState<Extract<Response, { action: 'opened' }>>()
  const [preview, setPreview] = useState<Extract<Response, { action: 'preview' }>>()
  const [saved, setSaved] = useState<Extract<Response, { action: 'saved' }>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<keyof typeof progress>()
  const [loadingExample, setLoadingExample] = useState(false)
  const [start, setStart] = useState(0)
  const [showVerification, setShowVerification] = useState(false)
  const [showChecks, setShowChecks] = useState(false)
  const worker = useRef<Worker | undefined>(undefined)
  const exampleAbort = useRef<AbortController | null>(null)
  const version = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const signing = busy === 'sign'
  function stop() {
    version.current++
    window.clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current = undefined
  }
  useEffect(
    () => () => {
      exampleAbort.current?.abort()
      stop()
    },
    [],
  )
  async function loadExampleMaster() {
    if (!onLoadExample) return
    exampleAbort.current?.abort()
    const controller = new AbortController()
    exampleAbort.current = controller
    clear()
    setLoadingExample(true)
    try {
      const loaded = await onLoadExample(controller.signal)
      if (!controller.signal.aborted) {
        setFiles(loaded)
      }
    } catch {
      if (!controller.signal.aborted)
        setError('Could not load example files. Open Examples to download them.')
    } finally {
      if (!controller.signal.aborted) setLoadingExample(false)
    }
  }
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
      <StudioHeading
        title="Recut a licensed master"
        actions={
          original ? (
            <button className="fc-btn fc-btn-secondary" disabled={signing} onClick={clear}>
              Change files
            </button>
          ) : (
            onLoadExample && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  disabled={!!busy || loadingExample}
                  onClick={() => void loadExampleMaster()}
                >
                  {loadingExample && <Spinner size={13} />}
                  {loadingExample ? 'Loading example…' : 'Load example master'}
                </button>
                <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#examples">
                  <span>Offline example files</span>
                  <IconArrowRight size={14} />
                </a>
              </div>
            )
          )
        }
      >
        <p>Keep six seconds of the original mix. Reuse its payment and sign a new edition.</p>
      </StudioHeading>
      {!original && (
        <section className="fc-band recut-files">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              clear()
              setBusy('open')
              request({ action: 'open', files })
            }}
          >
            <fieldset className="fieldset-reset" disabled={!!busy || loadingExample}>
              <div className="console-header-bar">
                <p className="sp-field-hint">
                  Get the original and any backup from the producer, the brief from the client and a review kit or separate policy and validator files. Confirm their source independently.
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
                          setError('Choose a valid team setup file from an independently verified source.')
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
            <div className="mt-3">
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => setShowVerification(true)}
              >
                <IconInfo size={13} />
                <span>View verification details</span>
              </button>
              <Dialog.Root open={showVerification} onOpenChange={setShowVerification}>
                <Dialog.Portal>
                  <Dialog.Overlay className="scrim" />
                  <Dialog.Content className="inspector inspector-wide" aria-label="Verification details">
                    <div className="sp-modal-head">
                      <div>
                        <Dialog.Title>Verification details</Dialog.Title>
                        <Dialog.Description>
                          {original.epoch} · Purchased {formatUtcSeconds(context.purchasedAt)} · Ledger{' '}
                          {context.ledger}
                        </Dialog.Description>
                      </div>
                      <Dialog.Close asChild>
                        <button
                          type="button"
                          className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                          aria-label="Close"
                        >
                          <IconX size={15} />
                        </button>
                      </Dialog.Close>
                    </div>
                    <dl className="kv-grid mt-4">
                      <dt>Original edition</dt>
                      <dd>
                        <Fingerprint label="Original edition" value={context.editionDigest} />
                      </dd>
                      <dt>Transaction</dt>
                      <dd className="flex flex-wrap items-center gap-2">
                        <Fingerprint label="Transaction" value={context.txHash} />
                        {import.meta.env.STEMPROOF_SITE && (
                          <a
                            className="sp-explorer-link"
                            href={testnetTxUrl(context.txHash)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Stellar Expert <IconExternalLink size={12} />
                          </a>
                        )}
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
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </div>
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
              <div className="flex flex-wrap items-center gap-3 my-3">
                <span className="sp-field-hint">Recut edition</span>
                <Fingerprint label="Recut edition" value={preview.digest} />
                <span className="sp-field-hint">Editor</span>
                <Fingerprint label="Editor" value={original.editor} />
              </div>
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
                active && (original.epoch === TESTNET_IDENTITY.epoch ? (
                  signWithWallet ? <button className="fc-btn fc-btn-primary mt-3" disabled={signing}
                    onClick={async () => {
                      const id = ++version.current
                      setBusy('sign')
                      try {
                        const signature = await signWithWallet(original.editor, preview.digest)
                        if (id !== version.current) return
                        if (!signature) return setBusy(undefined)
                        request({ action: 'wallet', digest: preview.digest, signature })
                      } catch {
                        if (id !== version.current) return
                        setBusy(undefined)
                        setError('Connect the registered editor wallet and approve this recut.')
                      }
                    }}>Sign recut with wallet</button> : <p>Open Studio with the registered editor wallet to sign a new recut.</p>
                ) : (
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
                      {signing && <Spinner size={13} />}
                      {signing ? 'Signing recut…' : 'Sign recut'}
                    </button>
                  </form>
                ))
              )}
            </section>
          )}
        </>
      )}
      {busy && (
        <div className="fc-band">
          <LoadingNote label={progress[busy]} />
        </div>
      )}
      {error && (
        <div role="alert" className="sp-alert sp-alert-fail whitespace-pre-line break-words m-4 space-y-3">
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
                <div className="space-y-2">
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
                  {import.meta.env.STEMPROOF_SITE ? <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#new">
                    <span>Start a new approval round</span>
                    <IconArrowRight size={14} />
                  </a> : <p>Send the request privately. The producer can start a new approval round in Projects on the web.</p>}
                </div>
              )}
              <div className="mt-2">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  aria-expanded={showChecks}
                  onClick={() => setShowChecks((v) => !v)}
                >
                  <IconInfo size={13} />
                  View detailed checks
                </button>
                <p className="sp-card-subtle mt-2" hidden={!showChecks}>
                  {error}
                </p>
              </div>
            </>
          ) : (
            error
          )}
        </div>
      )}
    </>
  )
}
