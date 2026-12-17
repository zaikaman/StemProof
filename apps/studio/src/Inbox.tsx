import { useWallet } from './wallet/WalletContext'
import { useEffect, useRef, useState } from 'react'
import { projectScope } from '@stemproof/ui'
import { principal } from './orders/db'
import { api, KeyInput, unlockFiles, type Overview, type Parcel } from './Team'
import { checksum } from './sealed'
import { parts } from './offers/wire'

export default function Inbox({
  brief = false,
  disabled,
  review,
}: {
  brief?: boolean
  disabled: boolean
  review: (file: File, kind: 'brief' | 'quote' | 'consent') => Promise<void>
}) {
  const scope = projectScope()
  const path = 'spaces/' + scope?.space + '/'
  const [items, setItems] = useState<Parcel[]>([])
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const {wallet, openModal} = useWallet()
  const form = useRef<HTMLFormElement>(null)
  const current = useRef(review)
  current.current = review
  useEffect(() => {
    if (!scope || !principal) return
    let active = true
    async function refresh() {
      try {
        const data = await api<Overview>(path + 'overview')
        if (active)
          setItems(
            data.parcels.filter(
              (p) =>
                p.project === scope?.project &&
                p.recipient === principal &&
                (brief ? p.kind === 'brief' : ['quote', 'consent'].includes(p.kind)),
            ),
          )
      } catch {
        if (active) {
          setItems([])
          fail('Inbox unavailable. Check Team access or use a portable file.')
        }
      }
    }
    void refresh()
    const timer = setInterval(refresh, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [path, scope?.project, brief])
  if (!items.length && !error) return null
  async function open(p: Parcel) {
    wait(true)
    fail('')
    try {
      if (!wallet) return openModal({autoClose:true})
      const box = await unlockFiles(wallet)
      const data = new Uint8Array(await api<ArrayBuffer>(path + 'download?id=' + p.id, undefined, true))
      if (!p.digest || (await checksum(data)) !== p.digest)
        throw Error('Check this transfer in Team. Ask for a fresh copy.')
      const bytes = await box.open(data)
      const kind = p.kind
      if (kind !== 'brief' && kind !== 'quote' && kind !== 'consent') return
      if (kind !== 'brief') {
        const reply = JSON.parse(new TextDecoder().decode(bytes))
        const slot = kind === 'quote' ? reply.item.slot : reply.slot
        if (!p.part || parts[slot] !== p.part) throw Error('The signed part differs from the invitation.')
      }
      if (!form.current) return
      await current.current(new File([bytes.slice()], kind + '.json'), kind)
      await api(path + 'opened', { id: p.id })
      setItems((rows) => rows.map((r) => (r.id === p.id ? { ...r, opened: new Date().toISOString() } : r)))
      form.current?.reset()
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Check your wallet and retry.')
    } finally {
      wait(false)
    }
  }
  return (
    <form
      className="fc-band fc-band-tight"
      ref={form}
      aria-label="Project inbox"
      onSubmit={(e) => e.preventDefault()}
    >
      <h3>{brief ? 'Client briefs' : 'Returned approvals'}</h3>
      <p className="room-note">
        Unlock a response with your wallet. Review it against the current project before continuing.
      </p>
      <fieldset disabled={busy || disabled} className="fieldset-reset">
        <div className="room-list">
          <KeyInput />
        </div>
        {items.map((p) => (
          <div className="room-list" key={p.id}>
            <button type="button" className="fc-btn fc-btn-secondary" onClick={() => void open(p)}>
              Review {p.part ? p.part + ' ' : ''}
              {p.kind}
            </button>
            <span>
              {p.opened ? 'Opened' : 'Unread'} · Transfer expires {new Date(p.expires).toLocaleString()}
            </span>
          </div>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          {error}
        </p>
      )}
    </form>
  )
}
