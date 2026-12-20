import { useEffect, useState } from 'react'
import { WorkspaceFile } from './WorkspaceFile'
import { ActionDialog, IconDownload, IconUpload, IconKey } from '@stemproof/ui'
import { createRecoveryFile, importRecoveryFile } from './recoveryExport'

type Props = {
  account: string
  disabled: boolean
  mode: 'export' | 'import'
  onImported?: () => void
}

export function RecoveryDialog({ account, disabled, mode, onImported }: Props) {
  const [open, setOpen] = useState(false)
  const exporting = mode === 'export'
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (open) return
    setPassword('')
    setConfirm('')
    setFile(undefined)
    setError('')
    setStatus('')
  }, [open, mode])

  async function exportFile() {
    if (password.length < 8) throw Error('Use a passphrase of at least 8 characters.')
    if (password !== confirm) throw Error('The passphrases do not match.')
    const result = await createRecoveryFile(account, password)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(result.blob)
    link.download = result.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    setStatus('Exported ' + result.count + ' ' + (result.count === 1 ? 'order' : 'orders') + ' to ' + result.name + '. Keep the file and passphrase separate.')
    setPassword('')
    setConfirm('')
  }

  async function importFile() {
    if (!file) throw Error('Choose a .stemproof recovery file.')
    const result = await importRecoveryFile(file, password, account)
    setStatus('Recovered ' + result.imported + ' new ' + (result.imported === 1 ? 'order' : 'orders') +
      (result.merged ? ' and kept ' + result.merged + ' existing ' + (result.merged === 1 ? 'order' : 'orders') : '') +
      '. Private recordings still unlock through the paying wallet.')
    setPassword('')
    setFile(undefined)
    onImported?.()
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setStatus('')
    setError('')
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not read the recovery file.') }
    finally { setBusy(false) }
  }

  const mismatch = exporting && !!confirm && password !== confirm
  const ready = exporting ? password.length >= 8 && password === confirm : !!file && !!password
  return <ActionDialog disabled={disabled} open={open} onOpenChange={next => { if (!busy) setOpen(next) }}
    icon={exporting ? <IconDownload size={15}/> : <IconUpload size={15}/>}
    label={exporting ? 'Export recovery' : 'Import recovery'}
    title="Encrypted purchase recovery"
    description={exporting ? 'Back up this wallet’s orders, briefs and license evidence.' : 'Restore orders in this browser using the wallet that paid.'}>
    <form className="pw-recovery-dialog" onSubmit={event => {
      event.preventDefault()
      if (ready && !busy) void run(exporting ? exportFile : importFile)
    }} onChange={() => { setError(''); setStatus('') }}>
      <fieldset disabled={busy}>
        {exporting ? <div className="pw-key-note">
          <IconKey size={20}/>
          <p>Keep your passphrase separate. Anyone with both the file and passphrase can read your orders.</p>
        </div> : <WorkspaceFile label="Recovery file" hint=".stemproof · Verified offline before saving"
          accept=".stemproof,application/json" file={file} onChange={setFile}/>}
        <label>Passphrase
          <input className="sp-input" type="password" autoComplete={exporting ? 'new-password' : 'current-password'}
            minLength={exporting ? 8 : undefined} placeholder={exporting ? 'At least 8 characters' : 'Enter the file passphrase'}
            value={password} onChange={e => setPassword(e.target.value)} />
        </label>
        {exporting && <label>Confirm passphrase
          <input className="sp-input" type="password" autoComplete="new-password" minLength={8}
            aria-invalid={mismatch} aria-describedby={mismatch ? 'pw-match' : undefined}
            value={confirm} onChange={e => setConfirm(e.target.value)} />
        </label>}
        {mismatch && <p id="pw-match" role="alert">The passphrases do not match.</p>}
        <p className="sp-field-hint">Recordings stay separate and unlock through the paying wallet.</p>
        <button type="submit" className="fc-btn fc-btn-primary" disabled={!ready}>
          {exporting ? (busy ? 'Encrypting…' : 'Export recovery file') : (busy ? 'Verifying…' : 'Import recovery file')}
        </button>
      </fieldset>
      {error && <p role="alert" className="sp-alert sp-alert-fail">{error}</p>}
      {status && <p role="status" className="sp-alert sp-alert-pass">{status}</p>}
    </form>
  </ActionDialog>
}
