import { useEffect, useState } from 'react'
import type { StoredAttempt } from '../orders/db'
import { getAttempts } from '../orders/journal'
import { recoverFile, type RecoveryProps } from './recoverFile'

export function Recovery(props: RecoveryProps) {
  const { order } = props
  const [attempts,setAttempts] = useState<StoredAttempt[]>([])
  const [selected,setSelected] = useState(order.txHash)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(() => {
    getAttempts(order.key).then(setAttempts).catch(() => setMessage('Could not read the local journal.'))
  },[order.key,order.revision])
  const hash = order.status === 'reconciling' ? selected : order.txHash
  const saved = attempts.find(a => a.txHash === hash)
  async function load(file: File, archive: boolean) {
    if (busy || !hash) return
    setBusy(true)
    setMessage('Checking the file locally…')
    try {
      await recoverFile(props,hash,file,archive)
      setMessage('Verified and saved locally.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The file could not be verified.')
    } finally {
      setBusy(false)
    }
  }
  const picker = (archive:boolean) => <input type="file" accept=".json,application/json"
    disabled={busy || !hash} onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void load(file,archive)
    }}/>
  return <details>
    <summary>Recover evidence from a file</summary>
    <p>These checks run locally. No files are uploaded and no payment is sent.</p>
    {order.status === 'reconciling' && attempts.length > 1 &&
      <label>Transaction<select value={hash ?? ''} disabled={busy} onChange={e => setSelected(e.target.value)}>
        {attempts.map(a => <option key={a.txHash}>{a.txHash}</option>)}
      </select></label>}
    <label>Saved receipt JSON {picker(false)}</label>
    {saved?.ledger && saved.resultMetaXdr && saved.resultXdr
      ? <label>Archive transaction bundle for ledger {saved.ledger} {picker(true)}</label>
      : <p>Rebuilding a receipt needs the original ledger, result and operation metadata.
        If the journal and collector both lack these records after RPC history expires, evidence may be unrecoverable.</p>}
    <p role="status">{message}</p>
  </details>
}
