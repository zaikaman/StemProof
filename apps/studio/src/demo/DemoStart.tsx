import { useEffect, useRef, useState } from 'react'
import { StatusBadge } from '@stemproof/ui'
import { checkedFile, demoBase, epoch, parts } from './Fixtures'

const downloads = [
  ['Master A', 'masters/a.wav'],
  ['Master B', 'masters/b.wav'],
  ['Brief A', 'briefs/a.json'],
  ['Brief B', 'briefs/b.json'],
  ['Six-second recut', 'masters/recut.wav'],
  ['Listening WAV', 'masters/stripped.wav'],
  ['Backup', 'masters/a.stpf'],
] as const

export function DemoStart() {
  const [urls, setUrls] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const session = useRef(new AbortController())
  useEffect(() => {
    const controller = new AbortController()
    session.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => () => urls.forEach((url) => URL.revokeObjectURL(url)), [urls])
  async function load(path?: string) {
    const { signal } = session.current
    setBusy(true)
    setMessage('')
    try {
      if (!path) {
        const files = await Promise.all(parts.map((p) => checkedFile(p.path, signal)))
        if (!signal.aborted) setUrls(files.map((file) => URL.createObjectURL(file)))
      } else {
        const file = await checkedFile(path, signal)
        if (signal.aborted) return
        const link = document.createElement('a')
        link.download = path.split('/').at(-1)!
        link.href = URL.createObjectURL(file)
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 10000)
      }
    } catch {
      if (!signal.aborted)
        setMessage('Could not verify this example. Reopen the complete demo build and try again.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return (
    <section className="fc-band" aria-busy={busy}>
      <div className="section-top">
        <h2>Historical testnet purchases</h2>
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      </div>
      <p className="section-lead">
        15 December 2026 · {epoch}. Both campaigns use the same mix. The team controls the payer, all three
        recipients and the editor.
      </p>
      {urls.length ? (
        <div className="demo-parts">
          {urls.map((url, i) => (
            <label key={url} className="sp-field">
              {parts[i]!.path.split('/')[1]!.split('.')[0]}
              <audio controls preload="metadata" src={url} />
            </label>
          ))}
        </div>
      ) : (
        <button className="fc-btn fc-btn-primary mt-3" disabled={busy} onClick={() => void load()}>
          Load recordings
        </button>
      )}
      <h3 className="mt-4">Compare the two masters</h3>
      <p className="section-lead">
        Save both WAVs and choose a brief separately. Open the verifier from disk with the independently
        supplied policy and validators. Switch briefs to check the other campaign.
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        {downloads.map(([label, path]) => (
          <button
            key={path}
            className="fc-btn fc-btn-secondary fc-btn-sm"
            disabled={busy}
            onClick={() => void load(path)}
          >
            {label}
          </button>
        ))}
      </div>
      {message && (
        <p className="sp-alert sp-alert-fail mt-3" role="alert">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-4 mt-4">
        <a
          className="sp-link-btn"
          href={new URL('downloads/verifier.html', demoBase).href}
          download="verifier.html"
        >
          Offline verifier
        </a>
        <a
          className="sp-link-btn"
          href={new URL('downloads/studio-offline.html', demoBase).href}
          download="studio-offline.html"
        >
          Offline editor
        </a>
        <a
          className="sp-link-btn"
          href={new URL('downloads/SHA256SUMS', demoBase).href}
          download="SHA256SUMS"
        >
          SHA-256 checksums
        </a>
      </div>
    </section>
  )
}
