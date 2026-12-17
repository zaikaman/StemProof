import { useWallet } from '../wallet/WalletContext'
import { signWalletEdition } from '../wallet/edition'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { useContext } from 'react'
import { ShareContext } from '../shareContext'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { Dialog, Fingerprint, IconCopy, IconDownload, IconFile, IconInfo, IconX, LoadingNote, StatusBadge } from '@stemproof/ui'
import { liveQuery } from 'dexie'
import type { PurchaseSession } from '../timeline/Studio'
import type { TimelineStore } from '../timeline/store'
import type { MonoSource } from '../media/import'
import { reason } from '../offers/wire'
import { parts } from '../timeline/Track'
import { decodeOriginal } from '../timeline/commands'
import { encodeRecipe } from '../orders/project'
import { prepare, type Prepared } from './prepare'
import { signEdition } from './signEdition'
import { validate, reopen, write } from './validate'
import { download } from './download'
import { listEditions, saveEdition, type EditionRecord } from './editions'
import type { Mode } from './eligibility'

type Props = { edition?: string | undefined; paid: PurchaseSession; sources: MonoSource[]; store: TimelineStore }
const outputs = [
  ['listening', 'listening WAV', 'Stereo mix only. Excludes individual tracks, agreements and proof.'],
  ['private', 'private WAV', 'Playable mix with recoverable recordings, agreements and proof.'],
  ['backup', 'backup', 'The same private evidence. Keep it with the matching listening WAV.'],
] as const

export function DeliveryPanel({ paid, sources, store, edition }: Props) {
  const share = useContext(ShareContext)
  const { order } = paid
  const { wallet, openModal } = useWallet()
  const walletEdition = order.profile === TESTNET_IDENTITY.epoch
  const { revision, render } = useStore(store)
  const [records, list] = useState<EditionRecord[]>([])
  const confirmed = paid.trust.managed?.packet.payload.brief
  const [brief, select] = useState<Uint8Array | undefined>(()=>confirmed ? new TextEncoder().encode(confirmed) : undefined)
  const [signed, setSigned] = useState<{ revision: number; signature: string }>()
  const [shown, show] = useState<{ prepared: Prepared; sizes?: ReturnType<typeof validate> }>()
  const [error, fail] = useState('')
  const [notice, tell] = useState('')
  const [busy, wait] = useState(false)
  const [committing, commit] = useState(false)
  const [confirm, prompt] = useState(false)
  const [showEditions, setShowEditions] = useState(!!edition)
  const [showInstructions, setShowInstructions] = useState(false)
  const briefTicket = useRef(0)
  const ticket = useRef(0)
  const password = useRef<HTMLInputElement>(null)
  const key = useRef<HTMLInputElement>(null)
  const active =
    shown?.prepared.revision === revision && shown.prepared.input.brief === brief ? shown : undefined
  const prepared = active?.prepared
  const sizes = active?.sizes
  const client = prepared && JSON.parse(new TextDecoder().decode(prepared.input.brief))
  const signature = signed?.revision === revision ? signed.signature : undefined
  const describe = (e: unknown) =>
    e instanceof RangeError ? 'Insufficient memory. Close other tabs and retry.' : reason(e)
  useEffect(() => {
    const sub = liveQuery(() => listEditions(order)).subscribe({
      next: list,
      error: () => fail('Cannot read saved editions. Check local storage.'),
    })
    return () => sub.unsubscribe()
  }, [order])
  useLayoutEffect(() => {
    show(undefined)
    prompt(false)
    wait(false)
    tell('')
    fail('')
    return () => {
      ticket.current++
    }
  }, [revision, brief])
  useEffect(() => {
    if (!brief || !render) return
    show(undefined)
    try {
      const value = prepare(paid, sources, store, brief, signature)
      if (value.decision.listening) show({ prepared: value, sizes: validate(value) })
      else show({ prepared: value })
    } catch (e) {
      show(undefined)
      fail('Cannot prepare delivery. Check the client brief and recordings. ' + describe(e))
    }
  }, [brief, render, signature, paid, store, sources])
  const opener = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (confirm) key.current?.focus()
    else if (returnFocus.current) {
      returnFocus.current = false
      opener.current?.focus()
    }
  }, [confirm])
  function cancel() {
    returnFocus.current = true
    ticket.current++
    prompt(false)
    wait(false)
    tell('Signing cancelled. No new edition was saved.')
  }
  async function selectBrief(file: File) {
    select(undefined)
    fail('')
    ticket.current++
    const n = ++briefTicket.current
    try {
      if (file.size > 131072) throw Error('Client brief exceeds 128 KiB.')
      const raw = new Uint8Array(await file.arrayBuffer())
      if (n === briefTicket.current) select(raw)
    } catch (e) {
      fail(describe(e))
    }
  }
  async function complete(file?: File) {
    if (!brief || !prepared || busy) return
    const n = ++ticket.current
    const current = () => ticket.current === n && store.getState().revision === revision
    wait(true)
    fail('')
    tell('')
    if (file) setSigned(undefined)
    try {
      let signature: string
      if (file) signature = await reopen(file, prepared)
      else if (walletEdition) {
        if (!wallet) return openModal({ autoClose: true })
        signature = await signWalletEdition(wallet, prepared.input.manifest.edition.editor, prepared.digest)
      } else {
        const selected = key.current?.files?.[0]
        if (!selected || !password.current) throw Error('Choose the authorized editor key.')
        const secret = password.current.value
        password.current.value = ''
        signature = await signEdition(prepared, selected, secret, current)
      }
      if (!current()) return
      const value = prepare(paid, sources, store, brief, signature)
      if (value.digest !== prepared.digest) throw Error('The edition changed during confirmation.')
      validate(value)
      commit(true)
      await saveEdition(order, value, current)
      if (current()) {
        setSigned({ revision, signature })
        prompt(false)
      }
    } catch (e) {
      if (current()) fail(describe(e))
    } finally {
      commit(false)
      if (current()) wait(false)
    }
  }
  function open(record: EditionRecord) {
    try {
      const recipe = decodeOriginal(record.recipe)
      if (
        encodeRecipe(recipe.masterFrames, recipe.tracks, sources) !== record.recipe ||
        record.transactionHash !== order.txHash ||
        record.orderDigest !== order.digest ||
        (order.privateTerms[0]?.initialRecipe && order.privateTerms[0].initialRecipe !== record.recipe)
      )
        throw Error('This edition differs from the approved original.')
      store.getState().open(recipe)
      setSigned({ revision: store.getState().revision, signature: record.signature })
    } catch (e) {
      fail(describe(e))
    }
  }
  function send(mode: Mode) {
    if (!prepared || !sizes?.[mode] || store.getState().revision !== prepared.revision) return
    try {
      fail('')
      download(prepared, mode)
      tell('Download requested. Check your browser for the saved file or retry if cancelled.')
    } catch (e) {
      fail(describe(e))
    }
  }
  return (
    <section className="mix-delivery" aria-label="Edition delivery">
      <div className="section-top">
        <h2>Delivery</h2>
        {sizes && (
          <StatusBadge tone="pass">{sizes.private ? 'Verified edition' : 'Listening only'}</StatusBadge>
        )}
      </div>
      <p className="section-lead">
        Check the intended use and recipient against the client’s independent brief.
      </p>
      <div className="mix-line mt-3">
        {confirmed ? <p className="room-note">Using the client-confirmed campaign from this project.</p> : <label className="sp-field">
          Client brief JSON
          <input
            className="sp-input"
            type="file"
            accept=".json"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void selectBrief(file)
            }}
          />
        </label>}
        <label className="sp-field">
          Signed private WAV (optional)
          <input
            className="sp-input"
            type="file"
            accept=".wav"
            disabled={!prepared || busy}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void complete(file)
            }}
          />
        </label>
      </div>
      {records.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            onClick={() => setShowEditions(true)}
          >
            <IconFile size={13} />
            <span>Saved editions ({records.length})</span>
          </button>
          <Dialog.Root open={showEditions} onOpenChange={setShowEditions}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector" aria-label="Saved editions">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Saved editions ({records.length})</Dialog.Title>
                    <Dialog.Description>
                      Reopen a signed or prepared delivery stored on this device.
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      aria-label="Close"
                    >
                      <IconX size={15} />
                    </button>
                  </Dialog.Close>
                </div>
                <div className="sp-modal-list">
                  {edition && !records.some(r => r.digest === edition) && (
                    <p role="status">The selected edition is no longer available on this device.</p>
                  )}
                  {records.map((r) => (
                    <div key={r.key} className="sp-modal-row">
                      <div className="sp-modal-row-main">
                        <div className="sp-modal-row-title sp-mono">{r.digest === edition && <strong>Selected edition · </strong>}{r.digest.slice(0, 16)}…</div>
                        <p className="sp-field-hint mt-1">{new Date(r.createdAt).toLocaleString()}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        onClick={() => {
                          setShowEditions(false)
                          open(r)
                        }}
                      >
                        Open {r.digest.slice(0, 16)} · {new Date(r.createdAt).toLocaleString()}
                      </button>
                    </div>
                  ))}
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      )}
      {prepared && (
        <>
          <p className="mt-3">
            <strong>{client.label}</strong> · Advertising ·{' '}
            <span className="mix-date">
              {new Date(Number(client.useAt) * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC
            </span>
          </p>
          <div className="mix-details">
            {Object.entries({
              Campaign: client.campaignId,
              Recipient: client.recipientId,
              Editor: prepared.input.manifest.edition.editor,
              Purchase: order.digest,
              Transaction: order.txHash,
              Edition: prepared.digest,
            }).map(([label, value]) => (
              <span key={label}>
                <span>{label}</span> <Fingerprint label={'Delivery ' + label} value={String(value)} />
              </span>
            ))}
          </div>
          {prepared.decision.blockers
            .filter((f) => signature || f.reason !== 'BAD_EDITION_SIGNATURE')
            .map((f, i) => (
              <p className="sp-alert sp-alert-warn mt-2" key={i}>
                {parts[Number(f.target.split(':')[1])] ?? 'Edition'} · {f.detail}
              </p>
            ))}
          {!sizes &&
            prepared.decision.readyToSign &&
            (!confirm ? (
              <button
                type="button"
                className="fc-btn fc-btn-primary mt-3"
                disabled={busy}
                ref={opener}
                onClick={() => prompt(true)}
              >
                Review and sign
              </button>
            ) : (
              <div
                className="mt-3"
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !committing) cancel()
                }}
              >
                <p>
                  Confirm this original mix, the master fingerprint above and the recipient before signing.
                  Your key stays on this device.
                </p>
                <div className="mix-line items-end mt-3">
                  {!walletEdition && <><label className="sp-field">
                    Encrypted editor key
                    <input ref={key} type="file" className="sp-input" disabled={busy} />
                  </label>
                  <label className="sp-field">
                    Editor passphrase
                    <input
                      ref={password}
                      type="password"
                      autoComplete="off"
                      className="sp-input"
                      disabled={busy}
                    />
                  </label></>}
                  <button
                    type="button"
                    className="fc-btn fc-btn-primary"
                    disabled={busy}
                    onClick={() => void complete()}
                  >
                    {walletEdition && !wallet ? 'Connect editor wallet' : 'Sign original edition'}
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary"
                    disabled={committing}
                    onClick={cancel}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ))}
        </>
      )}
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail mt-3">
          {error}
        </p>
      )}
      {sizes && client && (
        <div className="my-4">
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            onClick={() => setShowInstructions(true)}
          >
            <IconInfo size={14} />
            <span>Delivery instructions for {client.label}</span>
          </button>
          <Dialog.Root open={showInstructions} onOpenChange={setShowInstructions}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector" aria-label={`Delivery instructions for ${client.label}`}>
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Delivery instructions for {client.label}</Dialog.Title>
                    <Dialog.Description>Share only the approved delivery files.</Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      aria-label="Close"
                    >
                      <IconX size={15} />
                    </button>
                  </Dialog.Close>
                </div>
                <p className="room-note mt-3">
                  {sizes.private
                    ? 'Send the private WAV or the listening WAV with its matching backup only to the approved recipient. Ask them to open Verify WAV and add the independently confirmed brief, policy and validators.'
                    : 'Send only the listening WAV. Private sources and agreements cannot be handed off.'}
                </p>
                <div className="sp-modal-footer">
                  <button
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    type="button"
                    onClick={() => {
                      const body = sizes.private
                        ? 'Send the private WAV or the listening WAV with its matching backup only to the approved recipient. Ask them to open Verify WAV and add the independently confirmed brief, policy and validators.'
                        : 'Send only the listening WAV. Private sources and agreements cannot be handed off.'
                      void navigator.clipboard
                        .writeText(client.label + '\n' + body)
                        .then(() => tell('Instructions copied.'))
                        .catch(() => tell('Select and copy the instructions above.'))
                    }}
                  >
                    <IconCopy size={13} />
                    <span>Copy instructions</span>
                  </button>
                  <Dialog.Close asChild>
                    <button type="button" className="fc-btn fc-btn-primary fc-btn-sm">
                      Done
                    </button>
                  </Dialog.Close>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      )}
      {outputs.map(([mode, label, detail]) => (
        <div key={mode} className="mix-output">
          <div>
            <strong>{label[0]!.toUpperCase() + label.slice(1)}</strong>
            {!!sizes?.[mode] && <span className="sp-mono"> · {sizes[mode].toLocaleString()} bytes</span>}
            <p className="sp-field-hint mt-1">{detail}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!sizes?.[mode] || busy}
              className="fc-btn fc-btn-secondary"
              onClick={() => send(mode)}
            >
              <IconDownload size={14} />
              Download {label}
            </button>
            {share && sizes?.[mode] && prepared && client && (
              <button
                type="button"
                disabled={busy}
                className="sp-link-btn"
                onClick={() =>
                  share({
                    kind: mode,
                    edition: prepared.digest,
                    size: sizes[mode],
                    recipientId: client.recipientId,
                    read: () => {
                      if (store.getState().revision !== prepared.revision || !validate(prepared)[mode])
                        throw Error('Delivery changed. Verify the edition again.')
                      return write(prepared.input, mode)
                    },
                  })
                }
              >
                Share {label}
              </button>
            )}
          </div>
        </div>
      ))}
      {share && sizes && (
        <p className="room-note">
          <a className="sp-link-btn" href="#team">
            Delivery history and revocation
          </a>{' '}
          in Team. Revoking access stops future retrievals. Saved copies remain with the recipient.
        </p>
      )}
      <p className="sp-field-hint">
        Send private files only to the authorized recipient. Anyone with the backup can recover the individual
        recordings and agreements.
      </p>
      {busy ? <LoadingNote as="p" compact label="Checking edition…" /> : <p role="status">{notice}</p>}
    </section>
  )
}
