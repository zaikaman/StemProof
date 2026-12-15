import { useEffect, useState } from 'react'
import { Dialog, IconFile, IconX } from '@stemproof/ui'
import type { StoredAttempt } from '../orders/db'
import { getAttempts } from '../orders/journal'
import { recoverFile, type RecoveryProps } from './recoverFile'

export function Recovery(props: RecoveryProps) {
  const { order } = props
  const [open, setOpen] = useState(false)
  const [attempts, setAttempts] = useState<StoredAttempt[]>([])
  const [selected, setSelected] = useState(order.txHash)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getAttempts(order.key)
      .then(setAttempts)
      .catch(() => setMessage('Could not read the local journal.'))
  }, [order.key, order.revision])

  const hash = order.status === 'reconciling' ? selected : order.txHash
  const saved = attempts.find((a) => a.txHash === hash)

  async function load(file: File, archive: boolean) {
    if (busy || !hash) return
    setBusy(true)
    setMessage('Checking the file locally…')
    try {
      await recoverFile(props, hash, file, archive)
      setMessage('Verified and saved locally.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The file could not be verified.')
    } finally {
      setBusy(false)
    }
  }

  const picker = (archive: boolean) => (
    <input
      type="file"
      accept=".json,application/json"
      className="sp-input"
      disabled={busy || !hash}
      onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void load(file, archive)
      }}
    />
  )

  return (
    <div className="mt-3">
      <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => setOpen(true)}>
        <IconFile size={14} />
        <span>Recover evidence from a file</span>
      </button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector" aria-label="Recover evidence from a file">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Recover evidence from a file</Dialog.Title>
                <Dialog.Description>Checks run locally. No files are uploaded.</Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                  <IconX size={15} />
                </button>
              </Dialog.Close>
            </div>
            {order.status === 'reconciling' && attempts.length > 1 && (
              <label className="sp-field mt-4">
                Transaction
                <select
                  className="sp-select sp-input-mono"
                  value={hash ?? ''}
                  disabled={busy}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  {attempts.map((a) => (
                    <option key={a.txHash}>{a.txHash}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="sp-field mt-4">
              Saved receipt JSON
              {picker(false)}
            </label>
            {saved?.ledger && saved.resultMetaXdr && saved.resultXdr ? (
              <label className="sp-field mt-3">
                Archive transaction bundle for ledger {saved.ledger}
                {picker(true)}
              </label>
            ) : (
              <p className="sp-field-hint mt-3">
                Rebuilding a receipt needs the original ledger, result and operation metadata.
              </p>
            )}
            {message && (
              <p role="status" className="sp-alert sp-alert-info mt-3">
                {message}
              </p>
            )}
            <div className="sp-modal-footer">
              <span />
              <Dialog.Close asChild>
                <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm">
                  Close
                </button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
