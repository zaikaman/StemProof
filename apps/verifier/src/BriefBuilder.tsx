import { ShareContext } from '@stemproof/studio-host'
import { useContext, useEffect, useState, type FormEvent } from 'react'
import { projectScope, Dialog, IconSliders, SleevePrint, utcInputToUnixSeconds, formatUtcSeconds } from '@stemproof/ui'

interface Props {
  existing?: boolean
  initial?: boolean | undefined
  onApply: (file: File) => void
}

const identifier = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
const hex64 = /^[a-f0-9]{64}$/

export function BriefBuilder({ onApply, initial, existing }: Props) {
  const scope = projectScope()
  const [saving, save] = useState(false)
  const [confirmed, showConfirmation] = useState<{ label: string; campaignId: string; recipientId: string; useAt: string }>()
  const [reviewer, allowShare] = useState(false)
  const [clientProject, setClientProject] = useState('')
  const share = useContext(ShareContext)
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

  useEffect(() => {
    if (!open || !import.meta.env.STEMPROOF_SITE || location.protocol !== 'https:') return
    const controller = new AbortController()
    const options = { signal: controller.signal, cache: 'no-store' as const }
    async function checkRole() {
      const me = await fetch('/api/v1/me', options)
      if (!me.ok) return
      const { spaces } = await me.json() as { spaces: { id: string; project: string | null; role: string; projectTitle?: string }[] }
      const matches = spaces.filter(s => !scope || (s.id === scope.space && (!s.project || s.project === scope.project)))
      allowShare(matches.some(s => s.role === 'reviewer'))
      const membership = matches.find(s => s.role === 'client')
      if (!scope || !membership) return
      const response = await fetch('/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/trust', options)
      if (!response.ok) throw Error()
      const info = await response.json()
      if (info.automatic && info.client) {
        setClientProject(membership.projectTitle || scope.project)
        if (info.confirmedBrief) showConfirmation(JSON.parse(info.confirmedBrief))
      }
    }
    void checkRole().catch(() => {
      if (scope && !controller.signal.aborted) setError('Could not check campaign status. Reopen the brief to retry.')
    })
    return () => controller.abort()
  }, [open, scope?.space, scope?.project])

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

  async function confirmCampaign() {
    if (!scope || saving) return
    save(true)
    try {
      const { json, file } = build()
      const path = '/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/'
      const r = await fetch(path + 'trust', { redirect: 'error', cache: 'no-store' })
      const info = await r.json()
      if (!r.ok || !info.automatic || !info.client)
        throw Error('Sign in as the invited client for this project.')
      if (info.confirmed) throw Error('This project already has a confirmed campaign.')
      if (
        !confirm(
          'Confirm this campaign for ' + clientProject + '? The workspace will store the campaign and client names, identifiers and use date. Project members can read these details. This confirmation cannot be edited.',
        )
      )
        return
      const response = await fetch(path + 'confirm', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          expectedRevision: info.revision,
          brief: JSON.parse(json),
        }),
      })
      if (!response.ok) throw Error('Could not confirm the campaign. Check the project and retry.')
      onApply(file)
      markIssued(true)
      showConfirmation(JSON.parse(json))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check your project access.')
    } finally {
      save(false)
    }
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
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm">
          <IconSliders size={14} />
          <span>Create a brief</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector brief-dialog">
          <SleevePrint id={fresh ? ids[0] : campaignId} />
          <Dialog.Title>Create campaign brief</Dialog.Title>
          <Dialog.Description>
            {fresh
              ? 'Before licensing an ad, send this brief to your producer. Keep a copy to check the finished mix. Each new brief has unique campaign and client IDs.'
              : 'For an existing delivery, ask the client for both IDs independently. Never use IDs taken from the WAV.'}
          </Dialog.Description>
          {clientProject && <p className="room-note">Project · {clientProject}</p>}
          {confirmed && (
            <div role="status" className="sp-card-subtle break-all">
              <strong>Campaign confirmed. The producer can now use it in this project.</strong>
              <p>{confirmed.label} · {formatUtcSeconds(confirmed.useAt)}</p>
              <details>
                <summary>Confirmed identifiers</summary>
                <p>Campaign <code>{confirmed.campaignId}</code></p>
                <p>Recipient <code>{confirmed.recipientId}</code></p>
              </details>
              <p>The fields below create a separate brief. They cannot change the confirmed campaign.</p>
            </div>
          )}
          <div className="fc-segmented mt-3">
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
              {clientProject && !confirmed && (
                <button
                  type="button"
                  disabled={saving}
                  className="fc-btn fc-btn-primary"
                  onClick={() => void confirmCampaign()}
                >
                  Confirm campaign for this project
                </button>
              )}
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
              {share && reviewer && (
                <button
                  className="fc-btn fc-btn-secondary"
                  type="button"
                  onClick={() => {
                    try {
                      const { json } = build()
                      if (
                        !confirm(
                          'Approve this campaign, recipient and intended use time for the producer? Keep your own copy for independent review.',
                        )
                      )
                        return
                      if (fresh) markIssued(true)
                      setOpen(false)
                      share({ kind: 'brief', read: () => new TextEncoder().encode(json) })
                    } catch (e) {
                      setError(e instanceof Error ? e.message : 'Check brief fields.')
                    }
                  }}
                >
                  Share brief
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
