import { useState } from 'react'
import { useWallet } from '../wallet/WalletContext'
import { CATALOG as ARRANGEMENT, TESTNET } from '../../../../packages/stellar/src/deployment'
import { authorize, enc, hex, request } from './api'

export function ReportRecording({ id, multi = false }: { id: string; multi?: boolean }) {
  const { wallet, setPickerOpen } = useWallet()
  const [statement, write] = useState('')
  const [receipt, confirm] = useState('')
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const submit = async () => {
    if (!wallet) return setPickerOpen(true)
    const text = statement.trim()
    if (!text) return
    report('')
    wait(true)
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
      const apiBase = multi ? '/api/v3/' : '/api/v2/'
      const proof = await authorize(wallet, 'report_recording', id + '/' + hex(new Uint8Array(digest)), {
        api: apiBase,
        deployment: multi ? ARRANGEMENT : TESTNET,
      })
      const result = await request<{ id: string }>(
        'stems/' + id + '/report',
        enc({ ...proof, wallet: wallet.account, statement: text }),
        'POST',
        multi ? '/api/v3/' : '/api/v2/',
      )
      confirm(result.id)
      write('')
    } catch (e) {
      report(
        e instanceof Error && !e.message.includes('settlement')
          ? e.message
          : 'Check for an existing report or an unavailable listing.',
      )
    } finally {
      wait(false)
    }
  }
  return (
    <details className="recording-report">
      <summary>Report an ownership issue</summary>
      {receipt ? (
        <p role="status">Report recorded · {receipt}. Follow this case under My reports in your musician dashboard.</p>
      ) : (
        <div>
          <p>
            The catalog operator receives your wallet address and statement. Reports do not automatically remove a
            recording. Keep personal details and private files out of your report.
          </p>
          <label>
            Ownership concern
            <input
              className="sp-input"
              maxLength={1500}
              disabled={busy}
              value={statement}
              onChange={(e) => write(e.target.value)}
              placeholder="Describe the issue and identify the original work"
            />
          </label>
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            disabled={busy || (!!wallet && !statement.trim())}
            onClick={submit}
          >
            {wallet ? 'Sign and submit report' : 'Connect wallet'}
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </details>
  )
}
