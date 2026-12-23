import { ActionDialog } from '@stemproof/ui'
import { useEffect, useState } from 'react'
import { recordingStorage } from './projects'

const size = (bytes: number) => (bytes / 1048576).toLocaleString(undefined, {maximumFractionDigits: 2}) + ' MiB'

export function RecordingStorage({ rows }: { rows: readonly unknown[] }) {
  const [stats, set] = useState<{ bytes: number; unused: number; free?: number | undefined }>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [confirming, setConfirming] = useState(false)
  async function scan(clean = false) {
    wait(true)
    fail('')
    try {
      const audio = await recordingStorage(clean)
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined)
      const free = estimate?.quota != null && estimate.usage != null
        ? Math.max(0, estimate.quota - estimate.usage) : undefined
      set({ ...audio, free })
    } catch {
      fail('Could not access local audio. Check browser storage and retry.')
    } finally {
      wait(false)
    }
  }
  const [open, toggle] = useState(false)
  useEffect(() => { if (open) void scan() }, [open, rows])
  return <details onToggle={e => toggle(e.currentTarget.open)}>
    <summary>Recording storage</summary>
    <div className="ar-storage">
      <p role="status">{busy ? 'Checking recordings…' : error || (stats &&
        size(stats.bytes) + ' of local audio and previews · ' +
        (stats.free == null ? 'Site quota unavailable' : 'About ' + size(stats.free) + ' available to this site'))}</p>
      <p>Cleanup removes only audio unused by saved Studio projects and versions. Keep private backups of your originals. Orders and wallet keys are separate.</p>
      <div className="ar-import">
        <button className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => void scan()}>Refresh storage</button>
        {stats && (
          <ActionDialog
            open={confirming}
            onOpenChange={setConfirming}
            disabled={busy || !stats.unused}
            label={'Remove unused audio · ' + size(stats.unused)}
            title="Remove unused audio?"
            description="Permanently remove all unused recordings from this browser?"
          >
            <div className="ar-import">
              <button
                type="button"
                className="fc-btn fc-btn-primary fc-btn-sm"
                onClick={() => {
                  setConfirming(false)
                  void scan(true)
                }}
              >
                Remove
              </button>
              <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </ActionDialog>
        )}
      </div>
    </div>
  </details>
}
