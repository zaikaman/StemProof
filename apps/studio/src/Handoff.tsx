import { useLayoutEffect, useRef, useState } from 'react'
import { IconCopy, IconDownload, IconArrowLeft, IconFolder, StudioHeading } from '@stemproof/ui'
import { LinkRow } from './Room'

// A message is separate from the machine-readable signed request or verified output.
export function Handoff({ kind }: { kind: 'client' | 'musician' }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const client = kind === 'client'
  const [name, setName] = useState('')
  const [project, setProject] = useState('')
  const [part, setPart] = useState('drums')
  const [feedback, set] = useState('')
  const [notes, change] = useState('')
  const message = [
    'Hello ' + (name.trim() || 'there') + ',',
    client
      ? 'Please review the mix for ' + (project.trim() || 'our campaign') + '.'
      : 'Please review your ' + part + ' contribution for ' + (project.trim() || 'our campaign') + '.',
    client
      ? '1. Confirm the campaign, recipient and intended release time with the client.\n\n2. In StemProof, choose Verify. Open the authorized private master, or use the listening copy and its matching verification backup. A listening copy alone cannot prove licensing.\n\n3. Add the client brief. Use the signed project records. Offline, choose More review options and add the signed package and independently verified issuer roots. For local projects, open an independently verified review kit. Review every failed or unresolved check before using the mix.\n\n4. Keep the private WAV, backup and PDF confidential.'
      : '1. On StemProof Home, choose Approve my recording. Select the attached request and your original ' +
        part +
        ' WAV.\n\n2. Confirm that the recording matches. Review permissions, deadline, price and payout address.\n\n3. Sign your quote with your Stellar wallet and return the response privately.\n\n4. When the final offer arrives, check the complete order before giving consent.',
    notes.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
  return (
    <>
      <StudioHeading
        headingRef={heading}
        title={client ? 'Client delivery' : 'Contributor request'}
        actions={
          <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#templates">
            <IconArrowLeft size={14} /> Back to templates
          </a>
        }
      >
        <p>
          Write a note to accompany the {client ? 'approved delivery' : 'request file'}. This message cannot
          grant rights or supply trust. Nothing is sent automatically.
        </p>
      </StudioHeading>
      <div className="handoff">
        <section className="room">
          <h2>Message details</h2>
          <label className="sp-field">
            Recipient name
            <input
              className="sp-input"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="sp-field">
            Project name
            <input
              className="sp-input"
              maxLength={120}
              value={project}
              onChange={(e) => setProject(e.target.value)}
            />
          </label>
          {!client && (
            <label className="sp-field">
              Recording
              <select className="sp-select" value={part} onChange={(e) => setPart(e.target.value)}>
                {['drums', 'bass', 'keys'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          )}
          <label className="sp-field">
            Additional instructions
            <textarea
              className="sp-input"
              maxLength={2000}
              value={notes}
              onChange={(e) => change(e.target.value)}
            />
          </label>
        </section>
        <section className="room">
          <h2>Message preview</h2>
          <div className="handoff-preview">{message}</div>
          <div className="flex gap-3 flex-wrap">
            <button
              className="fc-btn fc-btn-primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message)
                  set('Copied to clipboard.')
                } catch {
                  set('Select and copy the message or save the text file.')
                }
              }}
            >
              <IconCopy />
              Copy message
            </button>
            <button
              className="fc-btn fc-btn-secondary"
              onClick={() => {
                const a = document.createElement('a')
                a.href = URL.createObjectURL(new Blob([message], { type: 'text/plain;charset=utf-8' }))
                a.download = kind + '-instructions.txt'
                a.click()
                setTimeout(() => URL.revokeObjectURL(a.href), 10000)
              }}
            >
              <IconDownload />
              Download instructions
            </button>
          </div>
          {feedback && (
            <p role="status" className="sp-field-hint mt-3">
              {feedback}
            </p>
          )}
          <LinkRow
            href={client ? '#payments' : '#projects'}
            icon={<IconFolder />}
            title={client ? 'Payment history' : 'Open projects'}
            detail={
              client
                ? 'Check which files the recipient is allowed to receive.'
                : 'Download the specific request or final offer to send privately.'
            }
          />
        </section>
      </div>
    </>
  )
}
