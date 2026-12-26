import { useLayoutEffect, useRef, useState } from 'react'
import { IconUpload } from '@stemproof/ui'
import type { Session } from '../audio/arrange'
import { duration } from '../audio/arrange'
import { analyzeAudio } from '../catalog/audioAnalysis'
import { channelsToAnalysisPcm } from '../audio/stereoAnalysis'
import { RATE } from '../timeline/units'
import type { Cloud } from '../workspace/cloudFiles'
import { render } from './audio'
import { ask } from './client'

async function extract(file: File, signal: AbortSignal) {
  if (file.type !== 'application/pdf' || file.size > 4 * 1024 * 1024) throw Error('Choose a PDF under 4 MiB.')
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdf.GlobalWorkerOptions.workerSrc = worker.default
  const data = await file.arrayBuffer()
  signal.throwIfAborted()
  const job = pdf.getDocument({
    data,
    useWasm: false,
    disableFontFace: true,
    useWorkerFetch: false,
    stopAtErrors: true,
  })
  job.onPassword = () => {
    void job.destroy()
  }
  const stop = () => {
    void job.destroy()
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const doc = await job.promise
    let text = ''
    for (let i = 1; i <= Math.min(doc.numPages, 10) && text.length < 1600; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const body = content.items
        .map((t) => ('str' in t ? t.str : ''))
        .join(' ')
        .trim()
      if (body) text += 'Page ' + i + ' · ' + body + '\n'
    }
    if (!text) throw Error('No extractable text in the first ten pages.')
    return text.slice(0, 1600)
  } finally {
    signal.removeEventListener('abort', stop)
    await job.destroy()
  }
}

async function measure(session: Session, signal: AbortSignal) {
  const wav = await render(session, signal)
  const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await wav.arrayBuffer())
  signal.throwIfAborted()
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel))
  const first = channels[0] ?? new Float32Array(0),
    second = channels[channels.length - 1] ?? first
  const mono = channelsToAnalysisPcm(channels)
  const { bpm, musicalKey, energy } = analyzeAudio(mono)
  const levels = []
  for (let i = 0; i < first.length; i += 5 * RATE) {
    const end = Math.min(first.length, i + 5 * RATE)
    let sum = 0,
      peak = 0
    for (let j = i; j < end; j++) {
      const a = first[j]!,
        b = second[j]!
      sum += (a * a + b * b) / 2
      peak = Math.max(peak, Math.abs(a), Math.abs(b))
    }
    const db = (n: number) => (n ? (20 * Math.log10(n)).toFixed(1) : 'silent')
    levels.push(i / RATE + '–' + end / RATE + ' s: ' + db(Math.sqrt(sum / (end - i))) + ' / ' + db(peak))
  }
  return (
    'Protected preview · ' +
    duration(session) / RATE +
    ' s. Estimates: ' +
    (bpm ?? 'unknown') +
    ' BPM, ' +
    (musicalKey ?? 'unknown key') +
    ', energy ' +
    energy +
    '.\nRMS / peak (dBFS)\n' +
    levels.join('\n') +
    '\nClip ranges (s): ' +
    session.clips.map((c) => c.start / RATE + '–' + (c.start + c.to - c.from) / RATE).join(', ')
  ).slice(0, 1600)
}
type Note = { evidence: string; suggestion: string }
export function Advice({ session, send }: { session: Session; send: Cloud['supervisor'] }) {
  const [material, set] = useState<{ action: 'document' | 'critique'; name: string; prompt: string }>()
  const [result, show] = useState<Note[]>([])
  const [message, report] = useState('')
  const [busy, wait] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  function clear() {
    pending.current?.abort()
    set(undefined)
    show([])
    report('')
    wait(false)
    if (input.current) input.current.value = ''
  }
  useLayoutEffect(() => {
    clear()
    return () => pending.current?.abort()
  }, [session])
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController()
    pending.current = controller
    wait(true)
    report('')
    try {
      await task(AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]))
    } catch (e) {
      if (!controller.signal.aborted) report(e instanceof Error ? e.message : 'Could not analyze this selection.')
    } finally {
      if (!controller.signal.aborted) wait(false)
    }
  }
  return (
    <details className="sv-details">
      <summary>Mix critique and PDF notes</summary>
      <div className="sv-details-body">
        <div className="sv-media">
          <p className="sv-note">
            Prepare measurements or extract the first 1,600 characters from up to ten PDF pages locally. Review the
            exact text before sending. Keep confidential material out.
          </p>
          <div className="sv-row">
            <button
              className="fc-btn fc-btn-secondary fc-btn-sm"
              disabled={busy}
              onClick={() => {
                clear()
                void run(async (signal) => {
                  const prompt = await measure(session, signal)
                  signal.throwIfAborted()
                  set({ action: 'critique', name: 'Local mix measurements', prompt })
                })
              }}
            >
              Measure preview
            </button>
            <label className="sv-file-drop">
              <span className="sv-file-drop-icon" aria-hidden="true">
                <IconUpload size={15} />
              </span>
              <span className="sv-file-drop-copy">
                <strong>Read a PDF locally</strong>
                <span>Up to 10 pages · 4 MiB max</span>
              </span>
              <input
                type="file"
                ref={input}
                accept="application/pdf"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  clear()
                  if (file)
                    void run(async (signal) => {
                      const prompt = await extract(file, signal)
                      signal.throwIfAborted()
                      set({ action: 'document', name: file.name, prompt })
                    })
                }}
              />
            </label>
          </div>
          {material && (
            <>
              <strong>{material.name}</strong>
              <p className="sv-preview-box">{material.prompt}</p>
              <p className="sv-note">
                Suggestions cannot change a campaign, bypass CAP-0071 agent spending limits, skip human approval for private offers, or override offline verification quarantine.
              </p>
              <div className="sv-row">
                <button
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  disabled={busy}
                  onClick={() =>
                    run(async (signal) => {
                      const response = await ask(
                        { action: material.action, prompt: material.prompt },
                        signal,
                        '',
                        send,
                      )
                      signal.throwIfAborted()
                      show(response.notes)
                    })
                  }
                >
                  Send shown text for suggestions
                </button>
                <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={clear}>
                  {busy ? 'Cancel analysis' : 'Remove text'}
                </button>
              </div>
            </>
          )}
          {busy && !material && (
            <div className="sv-row">
              <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={clear}>
                Cancel analysis
              </button>
            </div>
          )}
          {(busy || message) && <p className="sv-status" role="status">{busy ? 'Working…' : message}</p>}
          {result.map((n, i) => (
            <p className="sv-note-card" key={i}>
              <strong>{n.evidence}</strong> · {n.suggestion}
            </p>
          ))}
        </div>
      </div>
    </details>
  )
}
