import { reviewConfidential } from '../../../packages/privateReview.ts'
import { useRef, useState } from 'react'
import { IconChevronDown, IconShieldCheck } from '@stemproof/ui'
import { initSync } from '@stemproof/generated/stemproof.js'
import { loadWasmModule } from '@stemproof/wasm-source'
import { limits } from '../../../packages/protocolLimits'
import { ConfidentialPayment } from './Payments'
import type { ConfidentialReport } from './report/model'

export function ConfidentialReview() {
  const [receipt, setReceipt] = useState<File>()
  const [keyName, setKeyName] = useState('')
  const [report, setReport] = useState<ConfidentialReport>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)

  async function check(file?: File, key?: File) {
    const run = ++generation.current
    setReceipt(file)
    setKeyName(key?.name ?? '')
    setReport(undefined)
    setError('')
    setBusy(Boolean(file))
    if (!file) return
    try {
      if (file.size > limits.conf + limits.proof || (key && key.size > limits.record))
        throw Error('File exceeds the offline verification limit.')
      initSync({ module: await loadWasmModule() })
      const data = new Uint8Array(await file.arrayBuffer())
      const opening = key && new Uint8Array(await key.arrayBuffer())
      try {
        if (run === generation.current) setReport(JSON.parse(reviewConfidential(data, opening)))
      } finally {
        opening?.fill(0)
      }
    } catch {
      if (run === generation.current)
        setError('Could not read these files. Check the file sizes and try again.')
    } finally {
      if (run === generation.current) setBusy(false)
    }
  }

  return (
    <details
      className="sp-evidence vt-strip"
      onToggle={(e) => {
        if (!e.currentTarget.open) void check()
      }}
    >
      <summary>
        <IconShieldCheck size={15} className="vt-row-icon" />
        <span>Check a confidential payment</span>
        <IconChevronDown size={15} className="vt-chevron" />
      </summary>
      <div
        className="vt-body conf-review"
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const files = Array.from(e.dataTransfer.files)
          const data = files.find((f) => /\.conf$/i.test(f.name)) ?? receipt
          const key = files.find((f) => /\.spview$/i.test(f.name))
          if (data) void check(data, key)
          else setError('Choose the settlement receipt first.')
        }}
      >
        <p>
          Verify a Stellar Testnet transfer offline. Check the WAV and campaign separately. Files stay on this
          device.
        </p>
        <div className="vt-file-grid">
          <label className="vt-file-card">
            Settlement receipt (.conf)
            <span className="fc-btn fc-btn-secondary fc-btn-sm">
              {receipt ? 'Replace receipt' : 'Choose receipt'}
            </span>
            <input
              className="sr-only"
              type="file"
              accept=".conf"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void check(file)
              }}
            />
          </label>
          {receipt && (
            <label className="vt-file-card conf-drop">
              Attach or drop an auditor view key (.spview)
              <span className="fc-btn fc-btn-secondary fc-btn-sm">
                {keyName ? 'Replace view key' : 'Choose view key'}
              </span>
              <input
                className="sr-only"
                type="file"
                accept=".spview"
                onChange={(e) => {
                  const key = e.target.files?.[0]
                  e.target.value = ''
                  if (key) void check(receipt, key)
                }}
              />
            </label>
          )}
        </div>
        {receipt && (
          <div className="conf-actions">
            <bdi>{receipt.name}</bdi>
            <button
              className="fc-btn fc-btn-secondary fc-btn-sm"
              type="button"
              onClick={() => void check()}
            >
              Clear receipt
            </button>
            {keyName && (
              <>
                <bdi>{keyName}</bdi>
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => void check(receipt)}
                >
                  Remove view key
                </button>
              </>
            )}
          </div>
        )}
        {busy && <p role="status">Verifying settlement…</p>}
        {error && <p role="alert">{error}</p>}
        {report && <ConfidentialPayment report={report} />}
      </div>
    </details>
  )
}
