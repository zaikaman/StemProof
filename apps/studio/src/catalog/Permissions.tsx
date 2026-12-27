import {
  channel,
  type SealedRequest,
  type SealedResponse,
} from '../../../../packages/stellar/src/negotiation'
import { deviceKey, recipientKey } from './inboxKeys'
import { TransferFiles, type Prepared } from './LicenseScreen'
import { ViewKeyExport } from './Delivery'
import { ConfidentialCheckout } from './ConfidentialCheckout'
import { useEffect, useState } from 'react'
import {
  Fingerprint,
  IconClock,
  IconInfo,
  IconRefresh,
  IconShieldCheck,
  Pagination,
  Spinner,
  StatusBadge,
  formatUtcSeconds,
  unixSecondsToUtcInput,
  utcInputToUnixSeconds,
  type BadgeTone,
} from '@stemproof/ui'
import type { PayoutWallet } from '@stemproof/stellar'
import { arrangementInputs } from '@stemproof/generated/stemproof.js'
import { CATALOG as ARRANGEMENT } from '../../../../packages/stellar/src/deployment'
import { privateLicense, type Permission, type Proposal } from '../../../../packages/stellar/src/permission'
import { briefFor } from '../../../../packages/stellar/src/compliance'
import { authorize, download, enc, hex, requestWithMeta, type Dashboard } from './api'
import { editRights, requiredEdits, type Listing, applyPermission } from './arrangement'
import { pack, type Session } from '../audio/arrange'
import { randomId } from '../orders/project'
import { assetSymbolFor, musicianAddress } from './rules'
import { formatAssetAmount, formatAssetWithSymbol, parseAssetAmount, type AssetSymbol } from '../orders/money'
import type { Licensing } from '../timeline/projects'
import { resolveCheckoutBrief } from './brief'
import { signBoundEvidence, getActivePqKey } from './pqSigning'
import { useSignatureUnlock } from './useSignatureUnlock'
import { PQ_CTX_PRIVATE_GRANT } from '../../../../packages/stellar/src/pqKeys'
import { PqKeyBadge } from './PqKeyStatus'
import './permissions.css'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'

function statusTone(status: string): BadgeTone {
  if (status === 'accepted' || status === 'approved' || status === 'signed') return 'pass'
  if (status === 'declined' || status === 'rejected' || status === 'expired') return 'fail'
  if (status === 'countered' || status === 'pending') return 'warn'
  return 'neutral'
}

async function send(
  wallet: PayoutWallet,
  kind: 'license_request' | 'license_reply' | 'license_inbox',
  fields: object,
) {
  const payload = JSON.stringify({ kind, ...fields })
  const resource = hex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))),
  )
  const proof = await authorize(wallet, kind, resource, {
    api: '/api/v3/',
    deployment: ARRANGEMENT,
    payloadDigest: resource,
  })
  return requestWithMeta(
    'permissions',
    enc({ ...proof, wallet: wallet.account, payload }),
    'POST',
    '/api/v3/',
  )
}

function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the wallet and try again.')
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    run,
    feedback: error ? (
      <p className="sp-alert sp-alert-fail perm-alert" role="alert">
        {error}
      </p>
    ) : busy ? (
      <p className="perm-status" role="status">
        <Spinner size={14} />
        <span>Waiting for wallet authorization…</span>
      </p>
    ) : null,
  }
}

function Offer({ proposal, assetSymbol = 'XLM' }: { proposal: Proposal; assetSymbol?: AssetSymbol }) {
  const rights = [
    'Distribution',
    'Source handoff',
    ...editRights.filter(([bit]) => proposal.flags & bit).map(([, label]) => label),
  ]
  return (
    <div className="perm-offer">
      {proposal.confidentialMode && <span>Encrypted ERC-7984 · Public wallets</span>}
      {proposal.floor && proposal.useTime && <span>Private proof required · Minimum {formatAssetWithSymbol(proposal.floor, assetSymbol)} · Use {formatUtcSeconds(proposal.useTime)}</span>}
      <strong className="perm-offer-price">{formatAssetWithSymbol(proposal.price, assetSymbol)}</strong>
      <div className="perm-rights-chips" aria-label="Included rights">
        {rights.map((label) => (
          <span className="perm-chip" key={label}>
            {label}
          </span>
        ))}
      </div>
      <div className="perm-offer-window">
        <IconClock size={13} />
        <span>
          From {formatUtcSeconds(proposal.validFrom)} until {formatUtcSeconds(proposal.validUntil)}{' '}
          (exclusive)
        </span>
      </div>
      <div className="perm-agreement">{proposal.agreement}</div>
    </div>
  )
}

function TermsForm({
  initial,
  reply,
  submit,
  decline,
  assetSymbol = 'XLM',
}: {
  decline?: () => Promise<void>
  initial: Proposal
  reply: boolean
  submit: (offer: Proposal) => Promise<void>
  assetSymbol?: AssetSymbol
}) {
  const confidentialAllowed = assetSymbol === 'XLM'
  const { busy, run, feedback } = useAction()
  const [price, setPrice] = useState(formatAssetAmount(initial.price, assetSymbol))
  const [draft, setDraft] = useState(
    confidentialAllowed ? initial : { ...initial, confidentialMode: false, transferId: undefined },
  )
  const [prepared, prepare] = useState<Prepared>()
  const [compliance,setCompliance]=useState(false)
  const [minimum,setMinimum]=useState(formatAssetAmount(initial.price, assetSymbol))
  const [useTime,setTime]=useState(initial.validFrom)
  const changed = compliance ||
    !!initial.confidentialMode !== !!draft.confidentialMode ||
    (draft.confidentialMode && prepared?.id !== initial.transferId) ||
    price !== formatAssetAmount(initial.price, assetSymbol) ||
    draft.flags !== initial.flags ||
    draft.validFrom !== initial.validFrom ||
    draft.validUntil !== initial.validUntil ||
    draft.agreement !== initial.agreement
  return (
    <form
      className="perm-form"
      onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          const amount = parseAssetAmount(price, assetSymbol)
          if (!amount || amount > 9223372036854775807n)
            throw Error('Enter a positive Stellar payment amount.')
          if (+draft.validUntil <= Math.max(Date.now() / 1000, +draft.validFrom))
            throw Error('Choose a future end time after the start.')
          if (draft.confidentialMode && !confidentialAllowed)
            throw Error('Encrypted ERC-7984 settlement requires an XLM listing.')
          if (draft.confidentialMode && prepared?.price !== String(amount))
            throw Error('Use a transfer prepared for this exact price.')
          const prove = reply && draft.confidentialMode && compliance
          const floor=prove ? parseAssetAmount(minimum, assetSymbol) : undefined
          if(prove && (!floor || floor>amount))throw Error("Enter a positive minimum at or below the offered price.")
          await submit({
            ...draft,
            floor: floor?.toString(),
            useTime: prove ? useTime : undefined,
            price: String(amount),
            transferId: draft.confidentialMode ? prepared?.id : undefined,
          })
        })
      }}
    >
      <label className="perm-field">
        <span>Offered price in {assetSymbol}</span>
        <div className="perm-price-input">
          <input
            className="sp-input perm-mono"
            required
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
          <span className="perm-price-unit" aria-hidden="true">
            {assetSymbol}
          </span>
        </div>
      </label>

      <fieldset className="perm-fieldset">
        <legend>Confidential settlement</legend>
        <div className="perm-rights-grid">
          {[false, true].map((mode) => (
            <label className="perm-right-tile" key={String(mode)}>
              <input
                type="radio"
                name="settlement"
                disabled={mode && !confidentialAllowed}
                checked={!!draft.confidentialMode === mode}
                onChange={() => {
                  prepare(undefined)
                  setDraft({ ...draft, confidentialMode: mode, transferId: undefined })
                }}
              />
              {mode ? 'Encrypted ERC-7984' : 'Plaintext'}
            </label>
          ))}
        </div>
        {!confidentialAllowed && (
          <p className="perm-sub">Encrypted ERC-7984 requires an XLM listing. Plaintext {assetSymbol} offers settle on checkout_v4.</p>
        )}
        {reply && draft.confidentialMode && <>
          <label className="perm-right-tile"><input type="checkbox" checked={compliance}
            onChange={e=>setCompliance(e.target.checked)} />Require a private campaign proof</label>
          {compliance && <div className="zk-columns">
            <label className="perm-field">Minimum fee in {assetSymbol}
              <input className="sp-input" required inputMode="decimal" value={minimum} onChange={e=>setMinimum(e.target.value)} />
            </label>
            <label className="perm-field">Campaign use (UTC)
              <input className="sp-input" required type="datetime-local" step="1" value={unixSecondsToUtcInput(useTime)}
                onChange={e=>setTime(utcInputToUnixSeconds(e.target.value))} />
            </label>
          </div>}
        </>}
        {draft.confidentialMode && <TransferFiles onChange={prepare} />}
        {draft.confidentialMode && prepared && <ViewKeyExport opening={prepared.key} orderId={prepared.id} />}
      </fieldset>
      <fieldset className="perm-fieldset">
        <legend>Allowed edits</legend>
        <div className="perm-rights-grid">
          {editRights.map(([bit, label]) => (
            <label className="perm-right-tile" key={bit}>
              <input
                type="checkbox"
                checked={!!(draft.flags & bit)}
                onChange={() => setDraft({ ...draft, flags: draft.flags ^ bit })}
              />
              <span>{bit === 64 ? 'Recut shorter editions' : label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="perm-pair">
        {(['validFrom', 'validUntil'] as const).map((k) => (
          <label className="perm-field" key={k}>
            <span>{k === 'validFrom' ? 'Starts' : 'Ends before'} (UTC)</span>
            <input
              className="sp-input perm-mono"
              required
              type="datetime-local"
              step="1"
              value={unixSecondsToUtcInput(draft[k])}
              onChange={(e) => setDraft({ ...draft, [k]: utcInputToUnixSeconds(e.target.value) })}
            />
          </label>
        ))}
      </div>

      <label className="perm-field">
        <span>Agreement for distribution and source handoff</span>
        <textarea
          className="sp-textarea"
          required
          rows={4}
          value={draft.agreement}
          onChange={(e) => setDraft({ ...draft, agreement: e.target.value })}
        />
      </label>

      {feedback}

      <div className="perm-form-foot">
        <p className="perm-note">
          <IconInfo size={14} />
          <span>
            {reply
              ? 'Signing authorizes this buyer to pay under these terms for this campaign until expiry.'
              : 'The musician receives your wallet, campaign label, campaign and recipient IDs, arrangement digest and proposed terms. No payment yet.'}
          </span>
        </p>
        <div className="perm-form-actions">
          {decline && (
            <button
              type="button"
              className={secondary + ' perm-decline'}
              disabled={busy}
              onClick={() => void run(decline)}
            >
              Decline request
            </button>
          )}
          <button className={primary} disabled={busy}>
            {reply ? (changed ? 'Sign counteroffer' : 'Accept and sign') : 'Send request'}
          </button>
        </div>
      </div>
    </form>
  )
}

function Scope({ row }: { row: Permission }) {
  return (
    <div className="perm-scope">
      <div className="perm-scope-head">
        <span className="perm-scope-label">Campaign brief</span>
        <strong>{row.label}</strong>
      </div>
      {row.response?.floor && (
        <button type="button" className={secondary}
          onClick={() => download(row.id + '-brief.txt', new TextEncoder().encode(briefFor(row)))}>
          Download brief commitment
        </button>
      )}
      <div className="perm-scope-grid">
        <div className="perm-scope-cell">
          <span className="perm-cell-key">Buyer</span>
          <Fingerprint label="Buyer" value={row.buyer} />
        </div>
        <div className="perm-scope-cell">
          <span className="perm-cell-key">Campaign</span>
          <Fingerprint label="Campaign" value={row.campaignId} />
        </div>
        <div className="perm-scope-cell">
          <span className="perm-cell-key">Recipient</span>
          <Fingerprint label="Recipient" value={row.recipientId} />
        </div>
        <div className="perm-scope-cell">
          <span className="perm-cell-key">Arrangement</span>
          <Fingerprint label="Arrangement" value={row.commitment} />
        </div>
      </div>
    </div>
  )
}

function Inbox({
  wallet,
  stem,
  apply,
  rows,
  title,
  subtitle,
  validateScope,
}: {
  wallet: PayoutWallet
  stem?: Listing
  apply?: (row: Permission) => void
  rows?: Dashboard['listings']
  title?: string
  subtitle?: string
  validateScope?: (row: Permission) => void
}) {
  const { busy, run, feedback } = useAction()
  const { unlock, dialog } = useSignatureUnlock()
  const [items, setItems] = useState<(Permission & { sealed: SealedRequest })[]>()
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    if (stem || enabled) return
    let active = true
    async function checkBinding() {
      const device = await deviceKey(wallet)
      const published = await recipientKey(wallet.account)
      if (active && published.point === device.binding.point) setEnabled(true)
    }
    // No local key or no current publication. Enrollment requires an explicit click.
    void checkBinding().catch(() => undefined)
    return () => {
      active = false
    }
  }, [stem, wallet, enabled])
  const [locked, setLocked] = useState(0)
  const [offset, setOffset] = useState(0)
  const [totalCount, setTotalCount] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const pageSize = 20
  function load(start: number) {
    void run(async () => {
      const result = await send(wallet, 'license_inbox', { stemId: stem?.id, offset: start })
      const wire = result.data as (SealedRequest & {
        id: string
        buyer: string
        status: Permission['status']
        response: SealedResponse | null
        signature: string | null
      })[]
      const page: (Permission & { sealed: SealedRequest })[] = []
      const device = wire.length ? await deviceKey(wallet) : undefined
      for (const entry of wire) {
        const listing = stem ?? rows?.find((s) => s.id === entry.stemId)
        if (!listing || !device) continue
        try {
          const chat = await channel(device, entry.buyer, musicianAddress(listing.grant), entry)
          const request = await chat.read(entry)
          if (request.proposal.hybrid) throw Error('Unexpected signature in unsigned request.')
          privateLicense(listing.grant, request, entry.buyer, request.proposal)
          const response = entry.response && (await chat.readReply(entry.id, entry, entry.response))
          if (
            response &&
            (!entry.signature ||
              privateLicense(listing.grant, request, entry.buyer, response, entry.signature).digest !==
                entry.response?.digest)
          )
            throw Error('Invalid signature')
          page.push({
            ...request,
            sealed: entry,
            response,
            id: entry.id,
            signature: entry.signature,
            status: entry.status,
            buyer: entry.buyer,
          })
        } catch {
          continue
        }
      }
      setLocked(wire.length - page.length)
      setItems(page)
      setOffset(start)
      setTotalCount(result.totalCount)
      setHasMore(result.hasMore ?? page.length === pageSize)
    })
  }
  const toolbar = (
    <div className="perm-actions">
      {!stem && (
        <button
          type="button"
          className={secondary}
          disabled={busy || enabled}
          onClick={() =>
            void run(async () => {
              const device = await deviceKey(wallet, true)
              await send(wallet, 'license_inbox', { offset: 0, publish: device.binding })
              setEnabled(true)
            })
          }
        >
          {enabled ? 'Encrypted offers enabled' : 'Enable encrypted offers'}
        </button>
      )}
      <button type="button" className={secondary} disabled={busy} onClick={() => load(0)}>
        <IconRefresh size={13} />
        {items ? 'Refresh requests' : stem ? 'Check replies' : 'Open private requests'}
      </button>
    </div>
  )
  return (
    <div className={title ? 'perm-inbox-console' : 'perm-inbox-inline'}>
      {dialog}
      {title ? (
        <div className="perm-console-head">
          <div className="perm-console-title">
            <div className="perm-title-row">
              <h2>{title}</h2>
              {items && (
                <span className="perm-count-pill">
                  {totalCount ?? items.length} {(totalCount ?? items.length) === 1 ? 'request' : 'requests'}
                </span>
              )}
            </div>
            {subtitle && <p className="perm-sub">{subtitle}</p>}
          </div>
          {toolbar}
        </div>
      ) : (
        <div className="perm-inline-bar">
          <span className="perm-inline-label">Previous replies</span>
          {toolbar}
        </div>
      )}

      {locked > 0 && (
        <p className="perm-sub" role="alert">
          {locked} requests could not be authenticated or decrypted. Use the original browser and wallet.
        </p>
      )}
      {(feedback || items?.length === 0) && (
        <div className={title ? 'perm-inbox-body' : 'perm-inline-feedback'}>
          {feedback}
          {items?.length === 0 && (
            <div className="perm-empty">
              <p>No requests on this page.</p>
            </div>
          )}
        </div>
      )}

      {items && items.length > 0 && (
        <div className="perm-req-list">
          {items.map((row) => {
            const recording = stem ?? rows?.find((s) => s.id === row.stemId)
            if (!recording) return null
            async function reply(proposal?: Proposal) {
              let offer = null
              if (proposal) {
                const grant = recording!.grant
                const active = grant.asset ? await getActivePqKey(wallet.account) : undefined
                if (grant.pqKeyId && !active)
                  throw Error('Restore your ML-DSA-44 key before signing these terms.')
                const { digest } = privateLicense(grant, row, row.buyer, proposal, undefined, active?.keyId)
                if (active) {
                  const proof = await signBoundEvidence(wallet, active, digest, PQ_CTX_PRIVATE_GRANT, grant.checkout, unlock)
                  proposal = { ...proposal, hybrid: { ...proof, keyId: active.keyId } }
                }
                const signature = await wallet.signApproval('sign permission', digest)
                privateLicense(recording!.grant, row, row.buyer, proposal, signature)
                const chat = await channel(await deviceKey(wallet), row.buyer, wallet.account, row.sealed)
                const countered = Object.entries(proposal).filter(([k]) => k !== 'hybrid').some(([k, v]) =>
                  k === 'confidentialMode'
                    ? !!v !== !!row.proposal.confidentialMode
                    : v !== row.proposal[k as keyof Proposal],
                )
                offer = {
                  proposal: await chat.reply(row.id, row.sealed, proposal, digest, countered),
                  signature,
                  ...(proposal.hybrid && { pqSig: proposal.hybrid.pqSig, pqKeyId: proposal.hybrid.keyId }),
                }
              }
              const { data: replyData } = await send(wallet, 'license_reply', { id: row.id, offer })
              const { status } = replyData as { status: Permission['status'] }
              setItems((prev) =>
                prev?.map((r) =>
                  r.id === row.id
                    ? { ...r, status, response: proposal ?? null, signature: offer?.signature ?? null }
                    : r,
                ),
              )
            }
            return (
              <details className="perm-req" key={row.id}>
                <summary className="perm-req-summary">
                  <span className="perm-req-title">
                    <strong>{recording.title}</strong>
                    <span className="perm-req-label">{row.label}</span>
                  </span>
                  <StatusBadge tone={statusTone(row.status)}>{row.status}</StatusBadge>
                </summary>
                <div className="perm-req-body">
                  <div className="perm-req-meta">
                    <Scope row={row} />
                    <div className="perm-current-price">
                      <span className="perm-cell-key">Current catalog price</span>
                      <strong>{formatAssetWithSymbol(recording.grant.minPrice, assetSymbolFor(recording.grant))}</strong>
                      <PqKeyBadge owner={wallet.account} compact roleLabel="Hybrid PQ" />
                    </div>
                  </div>
                  <div className="perm-compare">
                    <div className="perm-offer-card">
                      <div className="perm-offer-head">
                        <strong>Requested terms</strong>
                      </div>
                      <Offer proposal={row.proposal} assetSymbol={assetSymbolFor(recording.grant)} />
                    </div>
                    <div className="perm-offer-card">
                      {row.response && (
                        <>
                          <div className="perm-offer-head">
                            <strong>Signed terms</strong>
                            <IconShieldCheck size={15} />
                          </div>
                          <Offer proposal={row.response} assetSymbol={assetSymbolFor(recording.grant)} />
                          <span>{row.response.hybrid ? 'Ed25519 + ML-DSA-44' : 'Ed25519'}</span>
                        </>
                      )}
                      {stem && row.response?.confidentialMode && (
                        <ConfidentialCheckout
                          row={row}
                          wallet={wallet}
                          stem={stem}
                          validateScope={validateScope}
                        />
                      )}
                      {stem && row.response && !row.response.confidentialMode && (
                        <div className="perm-apply-bar">
                          <button
                            type="button"
                            className={primary}
                            disabled={busy}
                            onClick={() => void run(async () => apply?.(row))}
                          >
                            {row.status === 'countered' ? 'Accept counteroffer' : 'Apply signed permission'}
                          </button>
                        </div>
                      )}
                      {!stem && row.status === 'pending' && (
                        <>
                          <div className="perm-offer-head">
                            <strong>Your reply</strong>
                          </div>
                          <TermsForm
                            initial={row.proposal}
                            assetSymbol={assetSymbolFor(recording.grant)}
                            reply
                            submit={reply}
                            decline={() => reply()}
                          />
                        </>
                      )}
                      {!row.response && (stem || row.status !== 'pending') && (
                        <div className="perm-empty perm-empty-compact">
                          <p>
                            {row.status === 'declined'
                              ? 'Request declined.'
                              : 'Waiting for the musician to respond.'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </details>
            )
          })}
        </div>
      )}
      {items && (
        <div className={title ? 'perm-pagination-wrap' : undefined}>
          <Pagination
            compact={!title}
            page={Math.floor(offset / pageSize) + 1}
            pageSize={pageSize}
            {...(totalCount !== null ? { totalItems: totalCount } : { hasMore, currentCount: items.length })}
            disabled={busy}
            onPageChange={(nextPage) => load((nextPage - 1) * pageSize)}
            label={title ? 'License requests pagination' : 'Previous replies pagination'}
            itemLabel={['request', 'requests']}
          />
        </div>
      )}
    </div>
  )
}

export function MusicianRequests({ wallet, rows }: { wallet: PayoutWallet; rows: Dashboard['listings'] }) {
  return (
    <section className="md-section perm-console" aria-label="License requests">
      <Inbox
        key={wallet.account}
        wallet={wallet}
        rows={rows}
        title="License requests"
        subtitle="Enable end-to-end encryption on this browser to receive offers. New devices receive only future requests. Keep this browser’s data to read existing terms."
      />
    </section>
  )
}

export function RequestPermission({
  wallet,
  stem,
  session,
  index,
  licensing,
  apply,
  applied,
  expanded,
}: {
  wallet: PayoutWallet
  stem: Listing
  session: Session
  index: number
  licensing: Licensing
  apply: (row?: Permission) => void
  applied: boolean
  expanded: boolean
}) {
  const [sent, setSent] = useState<string>()
  const [opened, setOpened] = useState(expanded)
  const scope = licensing.brief ?? licensing.ids
  const label = licensing.brief?.label ?? licensing.client.trim() + ' / ' + licensing.campaign.trim()
  const scopeId = scope && scope.campaignId + scope.recipientId
  const assetSymbol = assetSymbolFor(stem.grant)
  if (stem.grant.payeeMuxId != null) {
    return <p className="perm-sub">Current price · {formatAssetWithSymbol(stem.grant.minPrice, assetSymbol)}.
      Private offers require a direct musician G-address payout under the active v4 contract. Use the published terms for this recording.</p>
  }
  return (
    <details
      className="perm-inline-disclosure"
      data-applied={String(applied)}
      open={opened}
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary className="perm-inline-summary">
        <span className="perm-inline-summary-title">
          <span>{applied ? 'Signed permission applied' : 'Request permission'}</span>
        </span>
        {applied && <StatusBadge tone="pass">Active</StatusBadge>}
      </summary>

      <div className="perm-inline-body">
        {applied ? (
          <div className="perm-applied-row">
            <p className="perm-sub">
              Private signed terms are overriding public catalog terms for this campaign.
            </p>
            <button type="button" className={secondary} onClick={() => apply()}>
              Restore public terms
            </button>
          </div>
        ) : (
          <>
            <Inbox
              key={wallet.account + ':' + stem.id}
              wallet={wallet}
              stem={stem}
              validateScope={(row) => {
                if (
                  !scope ||
                  row.campaignId !== scope.campaignId ||
                  row.recipientId !== scope.recipientId ||
                  label !== row.label ||
                  row.stemId !== stem.id ||
                  row.buyer !== wallet.account
                )
                  throw Error('This offer belongs to another recording, buyer or campaign.')
                if (row.response && !(row.response.flags & 64)) {
                  const { recipe, packed } = pack(session)
                  if (JSON.parse(arrangementInputs(recipe, packed)).commitment !== row.commitment)
                    throw Error('This offer is locked to another arrangement.')
                }
              }}
              apply={(row) => {
                const { signedTerms } = applyPermission(stem, row, wallet.account, licensing)
                if (+signedTerms.validUntil <= Date.now() / 1000) throw Error('This offer has expired.')
                if (signedTerms.initialRecipe) {
                  const { recipe, packed } = pack(session)
                  if (JSON.parse(arrangementInputs(recipe, packed)).commitment !== signedTerms.initialRecipe)
                    throw Error('This offer is locked to a different arrangement.')
                }
                apply(row)
              }}
            />

            <div className="perm-request-compose">
              <p className="perm-sub">
                Offers and replies are encrypted end to end. Keep this browser’s data to open replies.
                Settlement determines what appears on Stellar.
              </p>
              {sent && sent === scopeId ? (
                <p className="perm-status perm-status-pass" role="status">
                  <IconShieldCheck size={15} />
                  <span>Request sent. Check replies here with the same wallet.</span>
                </p>
              ) : !scope || (!licensing.brief && (!licensing.client.trim() || !licensing.campaign.trim())) ? (
                <p className="perm-empty-hint">
                  <IconInfo size={14} />
                  <span>Enter the client and campaign or import a brief above.</span>
                </p>
              ) : (
                <>
                  <div className="perm-compose-head">
                    <div>
                      <strong>
                        {stem.title} · {label}
                      </strong>
                      <span className="perm-sub">Current price · {formatAssetWithSymbol(stem.grant.minPrice, assetSymbol)}</span>
                    </div>
                  </div>
                  <TermsForm
                    key={scopeId}
                    assetSymbol={assetSymbol}
                    reply={false}
                    initial={{
                      price: stem.grant.minPrice,
                      flags: (stem.grant.allowedFlags | 3 | requiredEdits(session, index)) & ~128,
                      validFrom: String(Math.max(+stem.grant.validFrom, Math.floor(Date.now() / 1000))),
                      validUntil: stem.grant.validUntil,
                      agreement: stem.agreement,
                    }}
                    submit={async (proposal) => {
                      const brief = resolveCheckoutBrief({
                        ...licensing,
                        imported: licensing.brief,
                        ...proposal,
                      })
                      const { recipe, packed } = pack(session)
                      const request = {
                        stemId: stem.id,
                        campaignId: brief.campaignId,
                        recipientId: brief.recipientId,
                        label: brief.label,
                        commitment: JSON.parse(arrangementInputs(recipe, packed)).commitment,
                        salt: randomId(),
                        proposal,
                      }
                      privateLicense(stem.grant, request, wallet.account, proposal)
                      const artist = musicianAddress(stem.grant)
                      const artistKey = await recipientKey(artist)
                      const device = await deviceKey(wallet, true)
                      const chat = await channel(device, wallet.account, artist, {
                        artistKey,
                        buyerKey: device.binding,
                      })
                      await send(wallet, 'license_request', { request: await chat.request(request) })
                      setSent(scopeId)
                    }}
                  />
                </>
              )}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
