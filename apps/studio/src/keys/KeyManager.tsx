import { useEffect, useRef, useState } from 'react'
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

export function KeyManager({ onSession }: { onSession: (session: KeySession | null) => void }) {
  const [creating, setCreating] = useState(true)
  const [role, setRole] = useState<KeyRole>('musician')
  const [expected, setExpected] = useState('')
  const [status, setStatus] = useState('Locked')
  const [active, setActive] = useState<KeySession | null>(null)
  const [busy, setBusy] = useState(false)
  const secret = useRef<HTMLInputElement>(null)
  const confirm = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<KeySession | null>(null)
  const operation = useRef(0)
  const notify = useRef(onSession)
  useEffect(() => { notify.current = onSession }, [onSession])

  function resetInputs() {
    if (secret.current) secret.current.value = ''
    if (confirm.current) confirm.current.value = ''
    if (input.current) input.current.value = ''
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
      if (!selected || selected.size > MAX_FILE_BYTES) throw new Error('Choose a saved encrypted key file up to 4 KiB.')
      const file = parseKeyFile(new Uint8Array(await selected.arrayBuffer()))
      const session = await unlock(file, role, password, expected || undefined, () => {
        if (token !== operation.current && current.current !== session) return
        current.current = null
        setActive(null)
        notify.current(null)
        setStatus('Locked')
      })
      if (token !== operation.current) {
        session.lock()
        return
      }
      current.current = session
      setActive(session)
      setExpected('')
      setStatus('Unlocked. Locks after five minutes without signing or on leaving the page.')
      notify.current(session)
    } catch (error) {
      if (token !== operation.current) return
      if (error instanceof DOMException && error.name === 'NotSupportedError') {
        setStatus('This browser does not support local Ed25519 signing.')
      } else {
        setStatus(error instanceof Error && error.constructor === Error ? error.message : 'Check your encrypted key and browser support.')
      }
    } finally {
      if (token === operation.current) setBusy(false)
    }
  }

  return <section aria-label="Signing keys">
    <h2>Signing keys</h2>
    <p>Keep the encrypted file and passphrase separately. Losing either prevents recovery.
      Never enter a wallet secret here.</p>
    {!active && <fieldset disabled={busy}>
      {!expected && <div className="key-choice" role="group" aria-label="Key action">
        {[true,false].map(create => <button key={String(create)} type="button" aria-pressed={creating===create}
          onClick={() => {
            if (creating === create) return
            resetInputs()
            setStatus('Locked')
            setCreating(create)
          }}>{create ? 'Create new' : 'Use existing'}</button>)}
      </div>}
      <label>Key role
        <select value={role} disabled={!!expected} onChange={event => {
          setRole(event.target.value as KeyRole)
          resetInputs()
          setStatus('Locked')
        }}>
          <option value="musician">Musician</option>
          <option value="editor">Editor</option>
        </select>
      </label>
      <label>Passphrase<input ref={secret} type="password" autoComplete="off" maxLength={512} /></label>
      {creating ? <>
        <p>{PASSPHRASE_HELP}</p>
        <label>Confirm passphrase<input ref={confirm} type="password" autoComplete="off" maxLength={512} /></label>
        <button type="button" onClick={() => void run(true)}>Create and download key</button>
      </> : <>
      <label>Encrypted key file<input ref={input} type="file" accept=".json" /></label>
      <button type="button" onClick={() => void run(false)}>Unlock key</button>
      </>}
      {expected && <button type="button" onClick={() => {
        resetInputs()
        setExpected('')
        setStatus('Locked')
      }}>Cancel reopen</button>}
    </fieldset>}
    {(expected || active) && <p>Compare this {role} public fingerprint with the independently confirmed key.
      <code className="break-all">{active?.publicKey ?? expected}</code></p>}
    {active && <button type="button" onClick={active.lock}>Lock key</button>}
    <p role="status">{busy ? 'Checking key…' : status}</p>
  </section>
}

