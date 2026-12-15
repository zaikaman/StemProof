import { useState } from 'react'
import { IconCopy, IconDownload } from '@stemproof/ui'
import { LinkRow } from './Room'

// A message is separate from the machine-readable signed request or verified output.
export function Handoff({ kind, close }: { kind: 'client' | 'musician'; close: () => void }) {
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
      ? '1. Confirm the campaign, recipient and intended release time with the client. Obtain your trust files separately from the independent reviewer.\n2. In StemProof, choose Verify WAV. Open the authorized private master, or use the listening copy and its matching verification backup. A listening copy alone cannot prove licensing.\n3. Add the client brief, policy and validator file. Review every failed or unresolved check before using the mix.\n4. Keep the private WAV, backup and PDF confidential.'
      : '1. Open Requests in StemProof. Select the attached request and your original ' +
        part +
        ' WAV.\n2. Confirm that the recording matches. Review permissions, deadline, price and payout address.\n3. Sign your quote with your musician key and return the response privately.\n4. When the final offer arrives, check the complete order before giving consent. Never send your key or passphrase.',
    notes.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
  return (
    <section className="room">
      <div className="fc-page-head">
        <h1 className="fc-page-title">{client ? 'Client delivery' : 'Contributor request'}</h1>
        <button type="button" className="sp-link-btn" onClick={close}>
          Back to templates
        </button>
      </div>
      <p className="room-note">
        Prepare a message to accompany the {client ? 'approved delivery' : 'request file'}. This note cannot
        grant rights or supply trust. Nothing is sent automatically.
      </p>
      <div className="grid-2">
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
      </div>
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
      <div className="fc-console p-5 mt-4 mb-4 whitespace-pre-wrap">{message}</div>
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
        href={client ? '#workspace' : '#projects'}
        icon={<IconDownload />}
        title={client ? 'Open orders' : 'Open projects'}
        detail={
          client
            ? 'Check which files the recipient is allowed to receive.'
            : 'Download the specific request or final offer to send privately.'
        }
      />
    </section>
  )
}
