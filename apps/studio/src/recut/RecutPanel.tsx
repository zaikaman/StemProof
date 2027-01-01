import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { readReviewKit, takeEditorFiles } from '@stemproof/ui'
import { loadWasmModule } from '@stemproof/wasm-source'
import { useEffect, useRef, useState } from 'react'
import './recut.css'
import {
  Dialog,
  Fingerprint,
  formatUtcSeconds,
  IconArrowRight,
  IconDownload,
  IconExternalLink,
  IconFile,
  IconInfo,
  IconX,
  LoadingNote,
  rootHref,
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
  ['wav', 'Production WAV', '.wav', 'Producer-supplied · private or stripped WAV · 96 MiB max'],
  ['backup', 'Private evidence backup', '.stpf', 'Producer-supplied · optional for a private licensed WAV · 60 MiB max'],
  ['brief', 'Client brief', '.json', 'Confirm independently · campaign, recipient and use date'],
  ['policy', 'Trust policy', '.json', 'Confirm independently · dated deployment policy'],
  ['validators', 'Validators', '.toml', 'Confirm independently · matching validator snapshot'],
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
  const workerInit = useRef(false)
  const exampleAbort = useRef<AbortController | null>(null)
  const version = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const signing = busy === 'sign'
  function stop() {
    version.current++
    window.clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current = undefined
    workerInit.current = false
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
  async function request(message: Request) {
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
      if (!workerInit.current) {
        const wasmModule = await loadWasmModule()
        if (id !== version.current || worker.current !== task) return
        workerInit.current = true
        task.postMessage({ id, request: message, wasmModule })
      } else {
        task.postMessage({ id, request: message })
      }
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
                <a className="fc-btn fc-btn-secondary fc-btn-sm" href={rootHref('#listen')}>
                  <span>Open guided demo</span>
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
        <section className="rc-loader recut-files">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              clear()
              setBusy('open')
              request({ action: 'open', files })
            }}
          >
            <fieldset className="fieldset-reset" disabled={!!busy || loadingExample}>
              <div className="rc-loader-head">
                <p>
                  Get the WAV and backup from the producer and the brief from the client. Use a separate reviewer’s kit or policy and validator files.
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
                          setError('Choose a valid review kit from an independently verified source.')
                      }
                    }}
                  />
                  Open review kit
                </label>
              </div>
              <div className="rc-file-rows">
                {fields.map(([key, label, accept, hint]) => {
                  const loaded = Boolean(files[key])
                  return (
                    <div key={key} className="rc-file-row" data-loaded={loaded ? 'true' : undefined}>
                      <label className="rc-file-label">
                        <span className="rc-ext-chip" aria-hidden="true">{accept}</span>
                        <span className="rc-file-meta">
                          <strong>{label}</strong>
                          <span>{files[key] ? <bdi className="sp-mono">{files[key]!.name}</bdi> : hint}</span>
                        </span>
                        <span className="rc-file-state" data-loaded={loaded ? 'true' : undefined}>
                          {loaded ? 'Loaded' : key === 'backup' ? 'Optional' : 'Required'}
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
                          {loaded ? 'Replace' : 'Browse'}
                        </span>
                      </label>
                      {key === 'backup' && files.backup && (
                        <button type="button" className="fc-btn fc-btn-ghost fc-btn-sm mr-3" onClick={() => select(key)}>
                          Remove
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              <div className="rc-loader-foot">
                <span className="sp-field-hint">
                  Brief, policy and validators · 128 KiB each.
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
          <section className="rc-verified">
            <div className="rc-verified-head">
              <h3>
                {files.wav?.name} · {duration(original.recipe.masterFrames)}
              </h3>
              <StatusBadge tone="pass">Verified original</StatusBadge>
            </div>
            {!original.blocked && (
              <p>
                Each selection is checked against the signed permissions for that exact six-second cut.
                Only the authorized editor can sign the new mix. The original grants and settlement cover
                the licensed use; the editor signs this cut separately.
              </p>
            )}
            <div>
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
                      {context.assetSymbol && (
                        <>
                          <dt>Settlement asset</dt>
                          <dd className="sp-mono">
                            {context.assetSymbol}
                            {context.asset ? ` (${context.asset})` : ''}
                          </dd>
                        </>
                      )}
                      {context.payeeMuxIds?.some((id) => id != null) && (
                        <>
                          <dt>Treasury routing IDs</dt>
                          <dd className="sp-mono">
                            {context.payeeMuxIds.filter((id) => id != null).join(', ')}
                          </dd>
                        </>
                      )}
                      {context.pqKeyIds?.length ? (
                        <>
                          <dt>PQ key IDs</dt>
                          <dd className="sp-mono">{context.pqKeyIds.join(', ')}</dd>
                        </>
                      ) : null}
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
            <section className="rc-sign-card">
              <h3>{saved ? 'Verified recut' : 'Sign this selection'}</h3>
              <div className="rc-id-strip">
                <span className="rc-id-pair">
                  <span>Recut edition</span>
                  <Fingerprint label="Recut edition" value={preview.digest} />
                </span>
                <span className="rc-id-pair">
                  <span>Editor</span>
                  <Fingerprint label="Editor" value={original.editor} />
                </span>
              </div>
              {saved ? (
                <>
                  <p>
                    Send the private licensed WAV and private evidence backup only to the named recipient. Both contain original recordings
                    and agreements. The listening WAV contains audio only.
                  </p>
                  <div className="rc-download-grid">
                    {([
                      ['private', 'Download private licensed WAV', 'Includes embedded evidence for authorized recipients'],
                      ['listening', 'Download listening WAV', 'Audio-only copy for review playback'],
                      ['backup', 'Download private evidence backup', 'Standalone .stpf evidence archive'],
                    ] as const).map(([mode, label, hint]) => (
                      <button
                        key={mode}
                        type="button"
                        className="rc-download-btn"
                        aria-label={label}
                        onClick={() => {
                          try {
                            downloadBytes(context.txHash, preview.digest, mode, saved.outputs[mode])
                          } catch {
                            setError('Download unavailable. Check memory and try again.')
                          }
                        }}
                      >
                        <IconDownload size={16} />
                        <span>
                          <strong>{label}</strong>
                          <small>{hint}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                active && (original.epoch === TESTNET_IDENTITY.epoch ? (
                  signWithWallet ? <div><button className="fc-btn fc-btn-primary" disabled={signing}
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
                        setError('Connect the paying wallet and approve this recut.')
                      }
                    }}>Sign recut with wallet</button></div> : <p>Open Studio with the paying wallet to sign a new recut.</p>
                ) : <p>Use the matching Testnet deployment to sign.</p>)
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
                  <p>Check the requested use with your client. Choose stems that permit this cut before paying for another license.</p>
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
