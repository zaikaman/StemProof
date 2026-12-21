import { useEffect, useRef, useState } from 'react'
import { IconUpload } from '@stemproof/ui'
import MatchWorker from './matchWorker?worker'
import { RATE } from '../timeline/units'

export function Reference({ rank }: { rank: (scores?: Map<string, number>) => void }) {
  const [file, select] = useState<File>()
  const [message, report] = useState('')
  const [busy, wait] = useState(false)
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  function clear() {
    task.current?.abort()
    rank()
    report('')
    wait(false)
    select(undefined)
  }
  async function match(file: File) {
    const controller = new AbortController()
    task.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
    const worker = new MatchWorker()
    signal.onabort = () => worker.terminate()
    wait(true)
    report('Preparing local audio similarity…')
    try {
      if (file.size > 24 * 1024 * 1024) throw Error()
      const context = new OfflineAudioContext(1, 1, RATE)
      const decoded = await context.decodeAudioData(await file.arrayBuffer())
      signal.throwIfAborted()
      if (decoded.duration > 120 || decoded.numberOfChannels > 2) throw Error()
      const mono = new Float32Array(decoded.length)
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const channel = decoded.getChannelData(c)
        for (let i = 0; i < mono.length; i++) mono[i] = mono[i]! + channel[i]! / decoded.numberOfChannels
      }
      const scores = await new Promise<Map<string, number>>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        worker.onerror = () => reject(Error())
        worker.onmessage = ({ data }) => (data.error ? reject(Error()) : resolve(new Map(data.scores)))
        worker.postMessage(mono, [mono.buffer])
      })
      signal.throwIfAborted()
      rank(scores)
      report(
        'Similarity ready for ' + scores.size + ' previews. Check the catalog to rank by reference and metadata.',
      )
    } catch {
      if (!controller.signal.aborted) {
        rank()
        report('Audio match unavailable. Using catalog metadata only.')
      }
    } finally {
      worker.terminate()
      if (!controller.signal.aborted) wait(false)
    }
  }
  return (
    <details className="sv-details">
      <summary>Match local audio</summary>
      <div className="sv-details-body">
        <p className="sv-note">
          Compare the middle 10 seconds on this device. Audio stays here. The first match downloads the 33 MB CLAP
          encoder and WASM runtime.
        </p>
        <div className="sv-row">
          <label className="sv-file-drop">
            <span className="sv-file-drop-icon" aria-hidden="true">
              <IconUpload size={15} />
            </span>
            <span className="sv-file-drop-copy">
              <strong>{file ? file.name : 'Reference up to 120 seconds'}</strong>
              <span>{file ? 'Audio selected locally' : 'Choose a local audio file to compare'}</span>
            </span>
            <input
              type="file"
              accept="audio/*"
              key={file ? 'selected' : 'empty'}
              hidden={!!file}
              onChange={(e) => select(e.target.files?.[0])}
            />
          </label>
          {file && (
            <>
              <button className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => match(file)}>
                Match on device
              </button>
              <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={clear}>
                {busy ? 'Cancel match' : 'Remove reference'}
              </button>
            </>
          )}
        </div>
        {message && <p className="sv-status" role="status">{message}</p>}
      </div>
    </details>
  )
}
