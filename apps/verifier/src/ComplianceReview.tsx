import { reviewCompliance } from '../../../packages/privateReview.ts'
import { useRef, useState } from 'react'
import { IconChevronDown, IconShieldCheck } from '@stemproof/ui'
import { initSync } from '@stemproof/generated/stemproof.js'
import { loadWasmModule } from '@stemproof/wasm-source'
import { limits } from '../../../packages/protocolLimits'
import { ComplianceFindings } from './Findings'
import type { ComplianceReport } from './report/model'

export function ComplianceReview() {
  const [files, setFiles] = useState<{ receipt?: File; brief?: File }>({})
  const [report, setReport] = useState<ComplianceReport>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const revision = useRef(0)
  async function select(next: typeof files) {
    const run = ++revision.current
    const { receipt, brief } = next
    setFiles(next)
    setReport(undefined)
    fail('')
    wait(false)
    if (!receipt || !brief) return
    wait(true)
    try {
      if (receipt.size > limits.conf + limits.proof + limits.zkpf || brief.size > 128)
        throw Error('File too large. Choose the redacted file and the separate commitment text file.')
      const [module, data, commitment] = await Promise.all([
        loadWasmModule(),
        receipt.arrayBuffer(),
        brief.text(),
      ])
      if (run !== revision.current) return
      initSync({ module })
      setReport(JSON.parse(reviewCompliance(new Uint8Array(data), commitment)))
    } catch (e) {
      if (run === revision.current)
        fail(e instanceof Error ? e.message : 'Could not read the proof. Choose the files again.')
    } finally {
      if (run === revision.current) wait(false)
    }
  }
  return (
    <details
      className="sp-evidence vt-strip"
      onToggle={(e) => {
        if (!e.currentTarget.open) void select({})
      }}
    >
      <summary>
        <IconShieldCheck size={15} className="vt-row-icon" />
        <span>Check private campaign compliance</span>
        <IconChevronDown size={15} className="vt-chevron" />
      </summary>
      <div className="vt-body zk-review">
        <p>
          Use the commitment from the client’s brief. The fee and client name stay hidden. Check the WAV
          separately.
        </p>
        <div className="vt-file-grid">
          {(['receipt', 'brief'] as const).map((key) => (
            <label key={key} className="vt-file-card">
              {key === 'receipt' ? 'Redacted file (.stpf)' : 'Independent brief commitment (.txt)'}
              <span className="fc-btn fc-btn-secondary fc-btn-sm">
                {files[key] ? 'Replace' : 'Choose file'}
              </span>
              <input
                type="file"
                className="sr-only"
                accept={key === 'receipt' ? '.stpf' : '.txt'}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void select({ ...files, [key]: file })
                }}
              />
              {files[key] && <bdi>{files[key].name}</bdi>}
            </label>
          ))}
        </div>
        {busy && <p role="status">Checking the proof and Testnet payment…</p>}
        {error && <p role="alert">{error}</p>}
        {report && <ComplianceFindings report={report} />}
        {(files.receipt || files.brief) && (
          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => void select({})}>
            Clear files
          </button>
        )}
      </div>
    </details>
  )
}
