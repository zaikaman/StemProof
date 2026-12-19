import { useEffect, useState } from 'react'
import { ActionDialog } from '@stemproof/ui'
import { createRecoveryFile, importRecoveryFile } from './recoveryExport'

type Props = {
  account: string
  open: boolean
  mode: 'export' | 'import'
  onClose: () => void
  onImported: () => void
}

export function RecoveryDialog({ account, open, mode, onClose, onImported }: Props) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!open) return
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
    onImported()
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not read the recovery file.') }
    finally { setBusy(false) }
  }

  return <ActionDialog wide={true} open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}
    label={mode === 'export' ? 'Export recovery' : 'Import recovery'}
    title="Encrypted purchase recovery"
    description={mode === 'export'
      ? 'Create a portable file of private order data for this wallet.'
      : 'Restore private order data on this browser from a recovery file.'}>
    <div className="sg-form pw-recovery-dialog">
      {mode === 'export' ? <>
        <p className="sp-field-hint">The file is encrypted with your passphrase using PBKDF2 and AES-256-GCM.
          It contains order details, evidence, brief and license terms, but never your lossless recordings.
          Anyone with the file and passphrase can read your private order data.</p>
        <label>Passphrase<input className="sp-input" type="password" autoComplete="new-password" minLength={8}
          value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label>Confirm passphrase<input className="sp-input" type="password" autoComplete="new-password" minLength={8}
          value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
        <button type="button" className="fc-btn fc-btn-primary" disabled={busy || password.length < 8 || password !== confirm}
          onClick={() => void run(exportFile)}>{busy ? 'Encrypting…' : 'Export recovery file'}</button>
      </> : <>
        <p className="sp-field-hint">Connect the wallet that paid for the orders. Imported evidence is verified offline before
          anything is saved. Recordings are not in the file and unlock through the paying wallet when you need them.</p>
        <label>Recovery file<input className="sp-input" type="file" accept=".stemproof,application/json"
          onChange={(e) => setFile(e.target.files?.[0])} /></label>
        <label>Passphrase<input className="sp-input" type="password" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button type="button" className="fc-btn fc-btn-primary" disabled={busy || !file || !password}
          onClick={() => void run(importFile)}>{busy ? 'Verifying…' : 'Import recovery file'}</button>
      </>}
      {error && <p role="alert" className="sp-alert sp-alert-fail">{error}</p>}
      {status && <p role="status" className="sp-alert sp-alert-pass">{status}</p>}
    </div>
  </ActionDialog>
}
