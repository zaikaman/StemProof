import { useState, type FormEvent } from 'react'
import { Dialog, IconSliders, SleevePrint, utcInputToUnixSeconds, unixSecondsToUtcInput } from '@stemproof/ui'

interface Props {
  onApply: (file: File) => void
}

const hex64 = /^[a-f0-9]{64}$/

export function BriefBuilder({ onApply }: Props) {
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [campaignId, setCampaignId] = useState('')
  const [recipientId, setRecipientId] = useState('')
  const [useDate, setUseDate] = useState(() => unixSecondsToUtcInput(Math.floor(Date.now() / 1000)))
  const [error, setError] = useState('')

  function build(): { file: File; json: string } {
    const cleanLabel = label.trim()
    if (!cleanLabel || cleanLabel.length > 120 || /[\u0000-\u001f\u007f]/.test(cleanLabel)) {
      throw new Error('Enter a project label between 1 and 120 characters.')
    }
    const cId = campaignId.trim().toLowerCase()
    const rId = recipientId.trim().toLowerCase()
    if (!hex64.test(cId)) {
      throw new Error('Campaign ID must be 64 lowercase hex characters.')
    }
    if (!hex64.test(rId)) {
      throw new Error('Recipient ID must be 64 lowercase hex characters.')
    }
    const useAt = utcInputToUnixSeconds(useDate)
    if (!useAt) {
      throw new Error('Select a valid UTC use date.')
    }
    const payload = {
      schema: 'stemproof/brief/1',
      campaignId: cId,
      recipientId: rId,
      label: cleanLabel,
      useCode: 1,
      useAt,
    }
    const json = JSON.stringify(payload, null, 2)
    const file = new File([json], `brief-${cId.slice(0, 8)}.json`, { type: 'application/json' })
    return { file, json }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      const { file } = build()
      onApply(file)
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check brief fields.')
    }
  }

  function handleDownload() {
    setError('')
    try {
      const { file, json } = build()
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      try {
        link.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check brief fields.')
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setError('')
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm">
          <IconSliders size={14} />
          <span>Create brief manually</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector brief-dialog">
          <SleevePrint id={campaignId} />
          <Dialog.Title>Create campaign brief</Dialog.Title>
          <Dialog.Description>
            Independent brief parameters. Everything stays in memory.
          </Dialog.Description>
          <form onSubmit={handleSubmit} className="brief-form">
            <label className="sp-field">
              Campaign label
              <input
                className="sp-input"
                required
                maxLength={120}
                placeholder="Autumn Launch Campaign"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label className="sp-field">
              Campaign ID (64 hex characters)
              <input
                className="sp-input sp-input-mono"
                required
                spellCheck={false}
                autoComplete="off"
                placeholder="2ac5c96398ba0758..."
                value={campaignId}
                onChange={(e) => setCampaignId(e.target.value)}
              />
            </label>
            <label className="sp-field">
              Recipient ID (64 hex characters)
              <input
                className="sp-input sp-input-mono"
                required
                spellCheck={false}
                autoComplete="off"
                placeholder="d6e8e4583f8d0071..."
                value={recipientId}
                onChange={(e) => setRecipientId(e.target.value)}
              />
            </label>
            <label className="sp-field">
              Intended use date and time (UTC)
              <input
                className="sp-input"
                type="datetime-local"
                step="1"
                required
                value={useDate}
                onChange={(e) => setUseDate(e.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="sp-alert sp-alert-fail">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2 mt-2">
              <button type="submit" className="fc-btn fc-btn-primary">
                Apply brief
              </button>
              <button type="button" className="fc-btn fc-btn-secondary" onClick={handleDownload}>
                Download JSON
              </button>
              <Dialog.Close asChild>
                <button type="button" className="fc-btn fc-btn-ghost">
                  Cancel
                </button>
              </Dialog.Close>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
