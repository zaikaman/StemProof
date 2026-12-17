import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  Fingerprint,
  GridTick,
  IconCopy,
  IconFile,
  IconInfo,
  IconX,
  LoadingNote,
  StatusBadge,
} from '@stemproof/ui'
import { createKeyFile, PASSPHRASE_HELP } from './crypto'
import { encodeKeyFile, MAX_FILE_BYTES, parseKeyFile, type KeyRole } from './keyfile'
import { unlock, type KeySession } from './session'

function saveKey(role: KeyRole, fingerprint: string, encrypted: string) {
  const url = URL.createObjectURL(new Blob([encrypted], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'stemproof-' + role + '-' + fingerprint.slice(0, 12) + '.private.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function KeyManager({
  onSession,
  invited = false,
  editor = false,
}: {
  editor?: boolean
  invited?: boolean
  onSession?: (session: KeySession | null) => void
}) {
  const [creating, setCreating] = useState(true)
  const [role, setRole] = useState<KeyRole>(editor ? 'editor' : 'musician')
  const [expected, setExpected] = useState('')
  const [status, setStatus] = useState('Locked')
  const [active, setActive] = useState<KeySession | null>(null)
  const [busy, setBusy] = useState(false)
  const [keyFileName, setKeyFileName] = useState('')
  const [copied, setCopied] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const secret = useRef<HTMLInputElement>(null)
  const confirm = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<KeySession | null>(null)
  const operation = useRef(0)
  const notify = useRef(onSession)
  useEffect(() => {
    notify.current = onSession
  }, [onSession])

  function resetInputs() {
    if (secret.current) secret.current.value = ''
    if (confirm.current) confirm.current.value = ''
    if (input.current) input.current.value = ''
    setKeyFileName('')
  }

  useEffect(() => {
    function close() {
      operation.current++
      current.current?.lock()
      resetInputs()
      setBusy(false)
    }
    window.addEventListener('pagehide', close)
    return () => {
      window.removeEventListener('pagehide', close)
      close()
    }
  }, [])

  async function run(create: boolean) {
    const token = ++operation.current
    setBusy(true)
    const password = secret.current?.value ?? ''
    const repeat = confirm.current?.value ?? ''
    const selected = input.current?.files?.[0]
    resetInputs()
    try {
      if (create) {
        const file = await createKeyFile(role, password, repeat)
        if (token !== operation.current) return
        saveKey(role, file.publicKey, encodeKeyFile(file))
        setCreating(false)
        setExpected(file.publicKey)
        setStatus('Reopen your encrypted download with the same passphrase before signing.')
        return
      }
      if (!selected || selected.size > MAX_FILE_BYTES) {
        throw new Error('Choose a saved encrypted key file up to 4 KiB.')
      }
      const file = parseKeyFile(new Uint8Array(await selected.arrayBuffer()))
      const session = await unlock(file, role, password, expected || undefined, () => {
        if (token !== operation.current && current.current !== session) return
        current.current = null
        setActive(null)
        notify.current?.(null)
        setStatus('Locked')
      })
      if (token !== operation.current) {
        session.lock()
        return
      }
      current.current = session
      setActive(session)
      setExpected('')
      setStatus(
        role === 'musician'
          ? 'Unlocked for one signature or five minutes.'
          : 'Unlocked. Locks after 5 minutes of inactivity.',
      )
      notify.current?.(session)
    } catch (error) {
      if (token !== operation.current) return
      if (error instanceof DOMException && error.name === 'NotSupportedError') {
        setStatus('This browser does not support local Ed25519 signing.')
      } else {
        setStatus(
          error instanceof Error && error.constructor === Error
            ? error.message
            : 'Check your encrypted key and browser support.',
        )
      }
    } finally {
      if (token === operation.current) setBusy(false)
    }
  }

  async function copyPublicKey(keyHex: string) {
    try {
      await navigator.clipboard.writeText(keyHex)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section aria-label="Signing keys">
      <div className="fc-band">
        <GridTick className="fc-tick-bl" />
        <GridTick className="fc-tick-br" />
        <div className="key-heading">
          <h2>{invited ? '1. Set up your signing key' : 'Signing keys'}</h2>
          <div className="flex items-center gap-3 flex-wrap">
            <StatusBadge tone={active ? 'pass' : 'neutral'}>
              {active ? `Unlocked (${role})` : 'Locked'}
            </StatusBadge>
            {!active && !expected && (
              <div className="fc-segmented" role="group" aria-label="Key action">
                {[true, false].map((create) => (
                  <button
                    key={String(create)}
                    type="button"
                    aria-pressed={creating === create}
                    onClick={() => {
                      if (creating === create) return
                      resetInputs()
                      setStatus('Locked')
                      setCreating(create)
                    }}
                  >
                    {create ? 'Create new' : 'Use existing'}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <p className="room-note">
          Signing keys prove your approval. Your payment wallet is separate. Never enter a wallet secret here.
        </p>
        {!onSession && (
          <p className="room-note">
            Leaving this panel locks your key. Unlock it again in the tool where you sign.
          </p>
        )}
      </div>

      <div className="fc-band">
        {!active && (
          <fieldset disabled={busy} className="fieldset-reset key-fieldset">
            {!invited && !editor && (
              <label className="sp-field role-select-field">
                Key role
                <select
                  className="sp-select"
                  aria-label="Key role"
                  value={role}
                  disabled={!!expected}
                  onChange={(event) => {
                    setRole(event.target.value as KeyRole)
                    resetInputs()
                    setStatus('Locked')
                  }}
                >
                  <option value="musician">Musician</option>
                  <option value="editor">Editor</option>
                </select>
                <span className="sp-field-hint">
                  {role === 'musician' ? 'Quote or approve a recording.' : 'Sign a final mix.'}
                </span>
              </label>
            )}

            {creating ? (
              <div className="mt-4">
                <div className="grid-2">
                  <label className="sp-field">
                    Passphrase
                    <input
                      ref={secret}
                      className="sp-input"
                      type="password"
                      autoComplete="off"
                      maxLength={512}
                    />
                  </label>
                  <label className="sp-field">
                    Confirm passphrase
                    <input
                      ref={confirm}
                      className="sp-input"
                      type="password"
                      autoComplete="off"
                      maxLength={512}
                    />
                  </label>
                </div>
                <p className="sp-field-hint mt-2">{PASSPHRASE_HELP}</p>
                <p className="room-note key-backup">
                  Back up the encrypted file and store the passphrase separately. You’ll need both to sign.
                </p>
                <div className="mt-4">
                  <button type="button" className="fc-btn fc-btn-primary" onClick={() => void run(true)}>
                    Create and download key
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-col gap-3">
                <div className="grid-2">
                  <label className="sp-field">
                    Passphrase
                    <input
                      ref={secret}
                      className="sp-input"
                      type="password"
                      autoComplete="off"
                      maxLength={512}
                    />
                  </label>

                  <div className="sp-field">
                    <span>Encrypted key file</span>
                    <label className="trust-console-row key-file-picker">
                      <span className="truncate sp-mono text-xs">
                        {keyFileName || 'Select .private.json'}
                      </span>
                      <input
                        ref={input}
                        type="file"
                        accept=".json"
                        aria-label="Encrypted key file"
                        className="sr-only-file"
                        onChange={(e) => setKeyFileName(e.target.files?.[0]?.name ?? '')}
                      />
                      <span className="fc-btn fc-btn-secondary fc-btn-sm" aria-hidden="true">
                        <IconFile size={13} />
                        <span>{keyFileName ? 'Replace' : 'Browse'}</span>
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 mt-1">
                  <button type="button" className="fc-btn fc-btn-primary" onClick={() => void run(false)}>
                    Unlock key
                  </button>
                  {expected && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost"
                      onClick={() => {
                        resetInputs()
                        setExpected('')
                        setStatus('Locked')
                      }}
                    >
                      Cancel reopen
                    </button>
                  )}
                </div>
              </div>
            )}
          </fieldset>
        )}

        {(expected || active) && (
          <div className="sp-card-subtle mt-3">
            <p className="room-note">Give your reviewer only your public key and public payout address.</p>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="sp-field-hint">Public key</span>
                <Fingerprint label={`${role} public key`} value={active?.publicKey ?? expected} />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => void copyPublicKey(active?.publicKey ?? expected)}
                >
                  <IconCopy size={13} />
                  <span>{copied ? 'Copied' : 'Copy key'}</span>
                </button>
                {active && (
                  <>
                    <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={active.lock}>
                      Lock key
                    </button>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      onClick={() => {
                        active.lock()
                        resetInputs()
                        setCreating(true)
                        setStatus(
                          'Ask your reviewer to revoke the old binding before re-enrolling. Keep the original backup.',
                        )
                      }}
                    >
                      Replace signing key
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {(busy || status !== 'Locked') && (
          busy ? (
            <LoadingNote as="p" compact className="mt-3 status-line" label="Checking key…" />
          ) : (
            <p role="status" className="sp-field-hint mt-3 status-line">
              {status}
            </p>
          )
        )}
        {!active && !expected && (
          <div className="key-recovery">
            <button
              type="button"
              className="fc-btn fc-btn-ghost fc-btn-sm"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen((v) => !v)}
            >
              <IconInfo size={14} />
              Lost the file or passphrase?
            </button>
            {helpOpen && (
              <p className="sp-card-subtle room-note mt-2">
                Try your encrypted backup with Use existing. If it’s lost, ask your reviewer to revoke the old
                binding. Choose Create new, enroll the replacement and request fresh terms. Older offers need
                the original signing key. Earlier transfers need their separate transfer key. Signing in
                cannot restore either key.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
