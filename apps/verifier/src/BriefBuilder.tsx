import { useId, useState, type FormEvent } from 'react'
import { Dialog, IconX, IconSliders, SleevePrint, utcInputToUnixSeconds } from '@stemproof/ui'

interface Props {
  existing?: boolean
  initial?: boolean | undefined
  onApply: (file: File) => void
  className?: string
}

const identifier = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
const hex64 = /^[a-f0-9]{64}$/

export function BriefBuilder({ onApply, initial, existing, className = 'fc-btn fc-btn-secondary fc-btn-sm' }: Props) {
  const [open, setOpen] = useState(!!initial)
  const [fresh, setFresh] = useState(!existing)
  const [issued, markIssued] = useState(false)
  const [client, setClient] = useState('')
  const [ids, regenerate] = useState(() => [identifier(), identifier()] as const)
  const [label, setLabel] = useState('')
  const [campaignId, setCampaignId] = useState('')
  const [recipientId, setRecipientId] = useState('')
  const [useDate, setUseDate] = useState('')
  const [error, setError] = useState('')
  const dateHintId = useId()

  function build(): { file: File; json: string } {
    if (fresh && (!label.trim() || !client.trim())) throw Error('Enter a campaign name and client.')
    if (fresh && [label, client].some((value) => value.includes(' · ')))
      throw Error('Remove the middle dot separator from the campaign and client names.')
    const cleanLabel = fresh ? [label.trim(), client.trim()].join(' · ') : label.trim()
    if (!cleanLabel || cleanLabel.length > 120 || /[\p{Cc}\p{Cf}]/u.test(cleanLabel)) {
      throw new Error(
        'Use at most 120 characters for the complete label, including the client name and separator.',
      )
    }
    const cId = fresh ? ids[0] : campaignId.trim().toLowerCase()
    const rId = fresh ? ids[1] : recipientId.trim().toLowerCase()
    if (!hex64.test(cId)) {
      throw new Error('Campaign ID must be 64 lowercase hex characters.')
    }
    if (!hex64.test(rId)) {
      throw new Error('Recipient ID must be 64 lowercase hex characters.')
    }
    const rawDate = useDate.trim()
    if (!rawDate) {
      throw new Error('Select a valid UTC use date.')
    }
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?Z?$/i.exec(rawDate)
    if (!dateMatch) {
      throw new Error('Enter a valid UTC date and time (YYYY-MM-DDTHH:MM:SS).')
    }
    const [, year, month, day, hour, minute, second = '00'] = dateMatch
    const isoUtc = `${year}-${month}-${day}T${hour}:${minute}:${second}`
    const parsedUtc = new Date(isoUtc + 'Z')
    if (
      !Number.isFinite(parsedUtc.valueOf()) ||
      parsedUtc.getUTCFullYear() !== Number(year) ||
      parsedUtc.getUTCMonth() + 1 !== Number(month) ||
      parsedUtc.getUTCDate() !== Number(day) ||
      parsedUtc.getUTCHours() !== Number(hour) ||
      parsedUtc.getUTCMinutes() !== Number(minute) ||
      parsedUtc.getUTCSeconds() !== Number(second)
    ) {
      throw new Error('Select a valid UTC use date.')
    }
    const normalizedDate =
      rawDate === isoUtc || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(rawDate) ? rawDate : isoUtc
    const useAt = utcInputToUnixSeconds(normalizedDate)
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
    if (fresh) return handleDownload()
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
        if (fresh) markIssued(true)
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
        if (next) setFresh(!existing)
        setOpen(next)
        if (!next) setError('')
      }}
    >
      <Dialog.Trigger asChild>
        <button type="button" className={className}>
          <IconSliders size={14} />
          <span>Create a brief</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector brief-dialog">
          <div className="sp-modal-head">
            <div>
              <SleevePrint id={fresh ? ids[0] : campaignId} />
              <Dialog.Title>Create campaign brief</Dialog.Title>
              <Dialog.Description>
                {fresh
                  ? 'Before licensing an ad, send this brief to your producer. Keep a copy to check the finished mix. Each new brief has unique campaign and client IDs.'
                  : 'For an existing delivery, ask the client for both IDs independently. Never use IDs taken from the WAV.'}
              </Dialog.Description>
            </div>
            <Dialog.Close className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
              <IconX size={16} />
            </Dialog.Close>
          </div>
          <div className="fc-segmented">
            <button
              type="button"
              aria-pressed={fresh}
              onClick={() => {
                setFresh(true)
                setError('')
              }}
            >
              New campaign
            </button>
            <button
              type="button"
              aria-pressed={!fresh}
              onClick={() => {
                setFresh(false)
                setError('')
              }}
            >
              Existing IDs
            </button>
          </div>
          <form onSubmit={handleSubmit} className="brief-form">
            <label className="sp-field">
              Campaign label
              <input
                className="sp-input"
                required
                maxLength={120}
                placeholder="Autumn Launch Campaign"
                readOnly={fresh && issued}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            {fresh ? (
              <label className="sp-field">
                Client name
                <input
                  className="sp-input"
                  required
                  maxLength={80}
                  readOnly={issued}
                  value={client}
                  onChange={(e) => setClient(e.target.value)}
                />
              </label>
            ) : (
              <>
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
              </>
            )}
            <div className="flex flex-col gap-1.5">
              <label className="sp-field">
                Intended use date and time (UTC)
                <input
                  className="sp-input sp-input-mono"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  placeholder="YYYY-MM-DDTHH:MM:SS"
                  aria-describedby={dateHintId}
                  value={useDate}
                  onChange={(e) => setUseDate(e.target.value)}
                />
              </label>
              <span id={dateHintId} className="sp-field-hint">
                24-hour UTC format, e.g. 2030-01-01T00:00:00
              </span>
            </div>
            {fresh && issued && (
              <p className="sp-field-hint" role="status">
                Keep this brief and send a copy to the producer before licensing. Start another brief for a
                different client or campaign.
              </p>
            )}
            {error && (
              <p role="alert" className="sp-alert sp-alert-fail">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2 mt-2">
              <button type="submit" className="fc-btn fc-btn-primary">
                {fresh ? 'Download campaign brief' : 'Apply brief'}
              </button>
              {fresh ? (
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary"
                  onClick={() => {
                    markIssued(false)
                    regenerate([identifier(), identifier()] as const)
                    setLabel('')
                    setClient('')
                    setUseDate('')
                    setError('')
                  }}
                >
                  Start another brief
                </button>
              ) : (
                <button type="button" className="fc-btn fc-btn-secondary" onClick={handleDownload}>
                  Download JSON
                </button>
              )}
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
