import { useOrderDelivery } from './catalog/useOrderDelivery'
import { Supervisor } from './supervisor/Supervisor'
import { loadManualReview, reviewRecordings } from './supervisor/manualReview'
import { ManualReviewDetails } from './supervisor/ManualReviewDetails'
import { EditionPanel } from './catalog/EditionPanel'
import { RequestPermission } from './catalog/Permissions'
import type { Permission } from '../../../packages/stellar/src/permission'
import { matchesScore, exportCues } from './timeline/score'
import { LicenseFace, PayoutTotal } from './catalog/LicenseFace'
import { LicenseScreen, DeliveryProgress } from './catalog/LicenseScreen'
import { PreviewPermission } from '@stemproof/ui'
import { workingDifference, draftIdentity, versionStatus } from './timeline/versionStatus'
import { Overview } from './timeline/Overview'
import { Activity } from './workspace/Activity'
import { channel, duration, pack } from './audio/arrange'
import { isPreviewOnly, createReviewLink, listProducerReviews, hex, revokeReviewLink } from './catalog/api'
import { type ProducerReview, type ReviewLink } from '@stemproof/ui'
import { DeliveryStatus, unixSecondsToUtcInput, utcInputToUnixSeconds } from '@stemproof/ui'
import { list, original, type Licensing } from './timeline/projects'
import { applyPermission, renewMix, editRights, requiredEdits, resetEdit } from './catalog/arrangement'
import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  IconCheck,
  IconDownload,
  IconFolder,
  IconLayers,
  IconShieldCheck,
  IconUpload,
  IconWallet,
  IconX,
  StudioHeading,
  formatUtcSeconds,
} from '@stemproof/ui'
import Arrangement from './Arrangement'
import { CheckoutRecovery, useWallet } from './wallet/WalletContext'
import {
  history,
  licenseWindow,
  listings,
  preview,
  publishRecording,
  type Listing,
  type Saved,
} from './catalog/arrangement'
import {
  Catalog,
  MixRecovery,
  MixDownloads,
  Orders,
  PublishRecording,
  RecordingRow,
  type PublishStage,
} from './catalog/MixLicense'
import { assetSymbolFor, hasMixedAssets } from './catalog/rules'
import { formatAssetAmount, totalStroops } from './orders/money'
import { readBriefFile } from './catalog/brief'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'
const panels = {
  activity: [
    'Review inbox',
    'Refresh with your wallet to see feedback and manage access across projects. Timestamps refer to the shared version.',
  ],
  share: [
    'Client review',
    'Share a rendered listening copy. Anyone with the link can hear the draft and leave feedback.',
  ],
  browse: ['Browse recordings', 'Add up to 16 catalog previews. Review each recording’s terms before licensing.'],
  orders: [
    'Studio orders',
    'Orders for this wallet in this browser. If the receipt is pending, check again in a few minutes.',
  ],
}
type Panel = keyof typeof panels | 'publish' | 'review' | 'preparing' | 'delivery' | 'published'

import { useSignatureUnlock } from './catalog/useSignatureUnlock'

export default function LicensedMix({ supervising, active, publish, browsing, onProject, onSelection }: {
  active: boolean
  supervising?: boolean
  browsing: boolean
  publish: boolean
  onProject: (project: {id: string; name: string}) => void
  onSelection: (ids: string[]) => void
}) {
  const { wallet, setPickerOpen, busy: connecting, error: walletError } = useWallet()
  const [reviews, inbox] = useState<ProducerReview[]>([])
  const [previewAllowed,permit]=useState(false)
  const [link, share] = useState<ReviewLink>()
  const [target, replaceAt] = useState<number>()
  const [local, setLocal] = useState<File>()
  const [rows, show] = useState<Listing[]>([])
  const [saved, save] = useState<Saved[]>([])
  const [permissions,setPermissions]=useState<Permission[]>([])
  const [requestStem,setRequestStem]=useState<string>()
  const [confirmed, setConfirmed] = useState<Licensing>()
  const signature = useSignatureUnlock()
  const [password, protect] = useState('')
  const [panel, setPanel] = useState<Panel>()
  const [busy, wait] = useState(false)
  const [message, status] = useState('')
  const [error, report] = useState('')
  const {
    checkout, exportOrder, deliveryTask, processing, setProcessing, delivery, deliver,
    handoff, setHandoff, step, nextCheck,
  } = useOrderDelivery(wallet, setPanel, status, () => protect(''), signature.unlock)
  const trigger = useRef<HTMLElement | null>(null)
  const publisher = useRef<HTMLButtonElement>(null)
  const returningFocus = useRef(false)
  const pubHeadingRef = useRef<HTMLHeadingElement>(null)
  const [pubStage, setPubStage] = useState<PublishStage>('audio')
  const [published, confirm] = useState('')
  const account = wallet?.account
  const orders = saved.filter((s) => s.account === account)
  const params = new URLSearchParams(location.hash.split('?')[1])
  const requestedRecording = browsing && params.get('browse')
  const procurement = active && !supervising && !publish && !browsing ? params.get('procurement') : null
  const manual = procurement === null ? null : loadManualReview(procurement)
  const requested = params.get('orders')
  const renewRequested = params.get('renew') === '1' ? requested : null
  const renewRef = useRef<((order: Saved) => void) | undefined>(undefined)
  const handledRenew = useRef<string | null>(null)
  const sorted = orders.slice().sort((a, b) => Number(b.txHash === requested) - Number(a.txHash === requested))
  const pending = orders.some((s) => s.state === 'pending')
  useEffect(() => {
    if (!renewRequested) {
      handledRenew.current = null
      return
    }
    if (!active || !account || busy || handledRenew.current === renewRequested) return
    const order = orders.find((o) => o.txHash === renewRequested && o.state === 'settled')
    if (!order || !renewRef.current) return
    handledRenew.current = renewRequested
    renewRef.current(order)
  }, [active, account, busy, orders, renewRequested])
  useEffect(() => {
    return () => deliveryTask.current?.abort()
  }, [account, active, publish, browsing, requested, requestedRecording])
  useEffect(() => {
    if (active && publish) {
      trigger.current ??= publisher.current
      setPubStage('audio')
      setPanel('publish')
    } else if (active && requested !== null) open('orders')
    else if (active && (browsing || procurement !== null)) {
      replaceAt(undefined)
      setLocal(undefined)
      open('browse')
      if (procurement !== null) {
        show([])
        void refresh()
      } else void run(async () => show(await listings()), 'Loading catalog…')
    } else {
      protect('')
      setPanel(undefined)
      replaceAt(undefined)
      setLocal(undefined)
    }
  }, [active, publish, browsing, requested, requestedRecording, supervising, procurement])
  const publishPage = active && publish
  const publishAlert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (publishPage && error) publishAlert.current?.scrollIntoView?.({ block: 'nearest' })
  }, [publishPage, error])
  useEffect(() => {
    if (publishPage) {
      pubHeadingRef.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    } else if (active && returningFocus.current) {
      returningFocus.current = false
      trigger.current?.focus()
    }
  }, [publishPage, active, pubStage, panel])
  useEffect(() => {
    if (!publishPage) return
    function escape(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        !busy &&
        !event.defaultPrevented &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        setPanel(undefined)
        report('')
        confirm('')
        returningFocus.current = true
        location.replace('#studio')
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [publishPage, busy])
  useEffect(() => {
    let current = true
    save([])
    inbox([])
    setConfirmed(undefined)
    share(undefined)
    protect('')
    deliver(undefined)
    setProcessing(undefined)
    setPanel(current => current === 'delivery' || current === 'preparing' ? undefined : current)
    if (account)
      void history(account)
        .then((result) => {
          if (current) save(result)
        })
        .catch(() => report('Cannot open local orders.'))
    return () => {
      current = false
    }
  }, [account])

  function open(next: Panel) {
    setRequestStem(undefined)
    setConfirmed(undefined)
    if (next === 'publish') setPubStage('audio')
    if (!panel) trigger.current = document.activeElement as HTMLElement
    status('')
    report('')
    confirm('')
    setPanel(next)
  }
  async function run(task: () => Promise<void>, progress: string, refreshOrders = false) {
    wait(true)
    status(progress)
    report('')
    let failure = ''
    try {
      await task()
    } catch (e) {
      failure = e instanceof Error ? e.message : 'Unable to verify this request. Check permissions and the order.'
    } finally {
      if (refreshOrders && account) {
        try {
          save(await history(account))
        } catch {
          failure = [failure, 'Cannot read saved orders in this browser.'].filter(Boolean).join(' ')
        }
      }
      // Show the failure once order history is current and navigation is available again.
      if (failure) report(failure)
      status('')
      wait(false)
    }
  }
  const refresh = () => run(async () => show(await listings('checkout=1', true)), 'Checking catalog signatures…')
  function submit(form: HTMLFormElement, required: number, file: File) {
    const data = new FormData(form)
    const unlock = form.elements.namedItem('pqPassphrase')
    if (unlock instanceof HTMLInputElement) unlock.value = ''
    void run(async () => {
      const allowed = data.getAll('rights').reduce<number>((f, n) => f | Number(n), 3)
      if (required & ~allowed)
        throw Error(
          'This arrangement uses edits outside the proposed grant. Adjust the mix or select the permissions you want to grant before publishing.',
        )
      const assetSymbol = data.get('assetSymbol') === 'USDC' ? 'USDC' : 'XLM'
      const payeeKind = String(data.get('payeeKind') ?? 'classic_g')
      const payeeAddress = String(data.get('payeeAddress') ?? '').trim()
      const payeeMuxId = String(data.get('payeeMuxId') ?? '').trim()
      const publishedId = await publishRecording(
        file,
        wallet!,
        String(data.get('artist')),
        String(data.get('price')),
        String(data.get('agreement')),
        String(data.get('end')),
        allowed,
        {
          genre: String(data.get('genre')).trim() || 'Unspecified',
          ...(data.get('bpm') ? { bpm: Number(data.get('bpm')) } : {}),
          ...(data.get('key') ? { musicalKey: String(data.get('key')) } : {}),
        },
        {
          assetSymbol,
          ...(payeeKind === 'muxed_w' && payeeAddress ? { payee: payeeAddress } : {}),
          ...(payeeKind === 'muxed_w' && payeeMuxId ? { payeeMuxId } : {}),
        },
        data.has('pqKeyId')
          ? { keyId: String(data.get('pqKeyId')), passphrase: String(data.get('pqPassphrase')) }
          : undefined,
      )
      setPanel(publish ? 'published' : 'browse')
      confirm('Your signed recording is listed.')
      show([])
      status('Recording published. Refreshing catalog…')
      // Keep the new listing on page one even when v3 rows precede the v4 catalog.
      const updated = await listings()
      show(updated.toSorted((a, b) => Number(b.id === publishedId) - Number(a.id === publishedId)))
    }, 'Preparing your recording for signature…')
  }
  if (location.protocol === 'file:' && !publish) return <Arrangement active={active} onProject={onProject} />
  const connect = (
    <button className={primary} type="button" disabled={connecting} onClick={() => setPickerOpen(true)}>
      <IconWallet size={16} />
      Connect wallet
    </button>
  )
  return (
    <>{signature.dialog}<Arrangement
      {...(supervising ? { Supervisor } : {})}
      onSelection={onSelection}
      onProject={onProject}
      active={active}
      versionInfo={{
        status: row => wallet ? versionStatus(row, orders, reviews) : 'Connect the paying wallet to check approval and licenses',
        refresh: wallet ? async () => {
          const [links, purchases] = await Promise.all([listProducerReviews(wallet), history(wallet.account)])
          inbox(links)
          save(purchases)
        } : undefined,
      }}
      market={(originalSession, add, invalid, replace, update, project, draft, newProject, seek, picture) => {
        const { id: projectId, name: projectName, licensing, setLicensing } = project
        const { client, campaign, brief } = licensing
        const scope = brief ?? licensing.ids
        const label = brief?.label ?? client.trim() + ' / ' + campaign.trim()
        const activeOffers = permissions.filter(p => p.buyer===account && scope?.campaignId===p.campaignId &&
          scope.recipientId===p.recipientId && label===p.label)
        const session = panel === 'review' && account && activeOffers.length ? {
          ...originalSession,
          sources: originalSession.sources.map(source=>{
            const permission=activeOffers.find(p=>p.stemId===source.listing?.id)
            return permission && source.listing ? {...source,listing:applyPermission(source.listing,permission,account,licensing)} : source
          })
        } : originalSession
        const missing = (i: number) =>
          requiredEdits(session, i) & ~(session.sources[i]!.listing?.grant.allowedFlags ?? 1023)
        const conflict = session.sources.findIndex((_, i) => missing(i) !== 0)
        const required = target === undefined ? 3 : requiredEdits(session, target)
        const candidates =
          target === undefined
            ? rows
            : rows.filter(
                (r) =>
                  session.clips.every((c) => c.source !== target || c.to <= r.frames) &&
                  !(requiredEdits(session, target, r.frames) & ~r.grant.allowedFlags) &&
                  !(r.grant.allowedFlags & 128) &&
                  (!local || (r.grant.source === session.sources[target]?.id && r.grant.payee === account)),
              )

        const selected = session.sources.flatMap((s) => (s.listing ? [s.listing] : []))
        const requestedRows = manual ? reviewRecordings(manual, candidates) : []
        const complete = requestedRows.length > 0
        const otherSources = complete && originalSession.sources.some(source =>
          !requestedRows.some(row => source.listing?.id === row.id && source.listing.grantSignature === row.grantSignature))
        const inMix = complete && !otherSources && session.sources.length === requestedRows.length &&
          requestedRows.every(row => selected.some(s => s.id === row.id))
        const mixedAssets = hasMixedAssets(selected)
        const orderAssetSymbol = selected.length && !mixedAssets ? assetSymbolFor(selected[0]!.grant) : 'XLM'
        const prices = selected.map((s) => (s.grant.payee === account ? '0' : s.grant.minPrice))
        const total = mixedAssets ? 0n : totalStroops(prices)
        const dates = selected.length ? licenseWindow(selected) : undefined
        const useAt = brief?.useAt ?? licensing.useAt
        const outside = useAt ? selected.filter(({ grant }) =>
          +useAt < +grant.validFrom || +useAt >= +grant.validUntil) : []
        const dateError = dates && +dates.validUntil > +dates.validFrom && useAt !== undefined
          && (!useAt || +useAt < +dates.validFrom || +useAt >= +dates.validUntil)
        const dateReason = dateError && dates
          ? !useAt ? 'Enter a valid time or use the license start.'
            : +useAt < +dates.validFrom
              ? 'The requested use is before the license starts on ' + formatUtcSeconds(dates.validFrom) + '.'
              : 'The requested use must be before ' + formatUtcSeconds(dates.validUntil) + '.'
          : ''
        const reviewIssue = manual && (
          !inMix ? 'The mix must contain exactly the requested recordings.' :
          manual.campaignId && manual.campaignId !== scope?.campaignId + '-' + scope?.recipientId
            ? 'Import the original campaign brief before signing.' :
          manual.privateOffer && requestedRows.some(r => !activeOffers.some(p => p.stemId === r.id && p.response && p.signature))
            ? 'Apply the signed private offer for this campaign before paying.' :
          manual.amountUnits && total !== BigInt(manual.amountUnits)
            ? 'The total differs from the original request. Check the signed terms.' :
          selected.some(r => (r.grant.allowedFlags & (manual.requiredRightsMask ?? 0)) !== (manual.requiredRightsMask ?? 0))
            ? 'The signed terms do not cover all requested rights.' : '')
        const mixIssue =
          session.sources.length !== selected.length
            ? 'Remove local files or select each local clip to register or replace it.'
            : mixedAssets
              ? 'Mixed currencies (XLM and USDC). Swap recordings so every stem uses one currency.'
            : new Set(selected.map(s => s.grant.checkout)).size > 1
              ? 'These recordings use different checkout contracts. Choose recordings signed for the same contract.'
            : selected.some(s=>s.grant.allowedFlags & 1024 && +s.grant.validFrom>Date.now()/1000)
              ? 'Wait until the signed permission starts before paying.'
            : selected.some(isPreviewOnly)
              ? 'A recording needs approval for distribution and source handoff. Request permission from its musician or replace it.'
            : conflict >= 0
              ? session.sources[conflict]!.name + ' has restricted edits. Select its clip to resolve them.'
              : invalid
                ? 'Check your clip times before licensing.'
                : dates && +dates.validUntil <= +dates.validFrom
                  ? 'These licenses no longer overlap. Choose another recording.'
                  : dateError
                    ? brief
                      ? 'The brief’s intended use is outside the license period. Replace the brief with an updated one, or remove it to enter a new campaign.'
                      : 'Change the intended use time or choose “Use license start” to confirm this mix.'
                    : total === 0n
                      ? 'Include a paid recording from another wallet.'
                      : ''
        const issue = reviewIssue || mixIssue
        const startRenew = (order: Saved) =>
          void run(async () => {
            try {
              await newProject(await renewMix(order), order.brief.label + ' · New campaign')
              setPanel(undefined)
              if (location.hash.includes('renew=')) location.replace('#studio')
            } catch (err) {
              if (location.hash.includes('renew=')) window.history.replaceState(window.history.state, '', '#studio?orders=' + order.txHash)
              throw err
            }
          }, 'Checking current terms and loading previews…')
        renewRef.current = startRenew
        const purchased=orders.filter(o=>o.state==='settled'&&o.projectId===projectId).sort((a,b)=>b.created-a.created)[0]
        const ready = brief || (campaign.trim() && client.trim())
        const activity = wallet && (
          <>
            <button
              className={secondary}
              onClick={() => void run(async () => inbox(await listProducerReviews(wallet)), 'Checking activity…')}
            >
              Refresh review activity
            </button>
            {reviews.map((r) => (
              <div key={r.id} className="ar-form">
                <strong>
                  {r.projectTitle} · {r.revoked ? 'Revoked' : new Date(r.expiresAt).toLocaleString()}
                </strong>
                {r.lastExpiredAccess && (
                  <span className="sp-field-hint">
                    Last expired access · {new Date(r.lastExpiredAccess).toLocaleString()}
                  </span>
                )}
                <DeliveryStatus review={r} />
                <Activity
                  review={r}
                  jump={
                    r.versions.some(v => v.sourceProject === projectId) && session.clips.length && typeof AudioContext !== 'undefined'
                      ? (seconds) => {
                          setPanel(undefined)
                          seek(seconds)
                        }
                      : undefined
                  }
                />
                {!r.revoked && (
                  <button
                    className={secondary}
                    onClick={() =>
                      void run(async () => {
                        await revokeReviewLink(wallet, r.id)
                        if (link?.id === r.id) share(undefined)
                        if (handoff?.id === r.id) setHandoff(undefined)
                        inbox(reviews.map((item) => (item === r ? { ...item, revoked: true } : item)))
                      }, 'Revoking link…')
                    }
                  >
                    Revoke link
                  </button>
                )}
              </div>
            ))}
          </>
        )
        const files = delivery?.account === account ? delivery : undefined
        const screen = panel === 'review' || panel === 'preparing' || panel === 'delivery' ? panel : undefined
        const showPublishPage = publishPage && (panel === 'publish' || panel === 'published' || !panel)
        const modal = !showPublishPage && panel && panel in panels ? panel as keyof typeof panels : undefined
        const currentOrder = orders.find(item => item.txHash === processing?.txHash) ?? processing
        const wallets = new Set(selected.filter(s => s.grant.payee !== account).map(s => s.grant.payee)).size
        return {
          busy,
          screen: (active && screen && (
            <LicenseScreen stage={screen} busy={busy} message={message} error={error || walletError}
              canPause={screen === 'preparing' && step === 'receipt'}
              nextCheck={nextCheck}
              back={() => {
                deliveryTask.current?.abort()
                setPanel(undefined)
                protect('')
                report('')
                if (supervising || requested !== null || procurement !== null) location.replace('#studio')
                requestAnimationFrame(() => trigger.current?.focus())
              }}>
              {screen === 'review' && (
                <div className="fc-console license-sheet studio-license">
                  <div className="license-delivery">
                    {manual && <ManualReviewDetails handoff={manual} />}
                    <LicenseFace campaign={brief?.label || campaign.trim() || projectName || 'Untitled mix'}
                      client={brief ? 'Imported brief' : client.trim()} frames={duration(session)} recordings={selected.length} />
                    <div className="ar-brief">
                      <div className="ar-brief-head">
                        <h2>Campaign brief</h2>
                        <div className="ar-import">
                          {brief && <button className={secondary} onClick={() => setLicensing({ ...licensing, brief: undefined })}>
                            Remove brief
                          </button>}
                          <label className={'ar-file ' + secondary}>
                            <IconUpload size={15} />
                            {brief ? 'Replace brief' : 'Import brief'}
                            <input
                              type="file"
                              accept=".json"
                              onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                if (file)
                                  void run(
                                    async () => setLicensing({ ...licensing, brief: await readBriefFile(file) }),
                                    'Reading brief…',
                                  )
                              }}
                            />
                          </label>
                        </div>
                      </div>
                      {brief ? (
                        <div className="ar-brief-ids">
                          <p>{brief.label} · Intended use {formatUtcSeconds(brief.useAt)}</p>
                          <p>Campaign ID <code>{brief.campaignId}</code></p>
                          <p>Recipient ID <code>{brief.recipientId}</code></p>
                        </div>
                      ) : (
                        <div className="ar-fields">
                          <label>
                            Client
                            <input
                              className="sp-input"
                              placeholder="Client name" value={client}
                              onChange={(e) => setLicensing({ ...licensing, client: e.target.value })}
                              maxLength={55}
                            />
                          </label>
                          <label>
                            Campaign
                            <input
                              className="sp-input"
                              placeholder="Campaign name" value={campaign}
                              onChange={(e) => setLicensing({ ...licensing, campaign: e.target.value })}
                              maxLength={60}
                            />
                          </label>
                        </div>
                      )}
                      {!brief && dates && <label>
                        Intended use (UTC)
                        <input type="datetime-local" className="sp-input" step="1" aria-label="Intended use (UTC)"
                          min={unixSecondsToUtcInput(dates.validFrom)}
                          max={unixSecondsToUtcInput(+dates.validUntil - 1)}
                          aria-invalid={!!dateError}
                          aria-describedby={dateError ? 'license-date-error' : undefined}
                          value={unixSecondsToUtcInput(useAt)}
                          onChange={e => setLicensing({ ...licensing, useAt: e.target.value
                            ? utcInputToUnixSeconds(e.target.value) : undefined })} />
                      </label>}
                      {!brief && useAt && <button className={secondary} onClick={() =>
                          setLicensing({ ...licensing, useAt: undefined })}>Use license start</button>}
                      {dateError && (
                        <div className="sp-alert sp-alert-fail license-blocker" id="license-date-error" role="alert">
                          <strong>{brief ? 'Brief date outside the license period' : 'Intended use outside the license period'}</strong>
                          {dateReason}
                          {outside.length > 0 && <span>Not covered by {outside.map(s => s.title).join(', ')}.</span>}
                        </div>
                      )}
                      {dates && +dates.validUntil > +dates.validFrom && <p className="sp-field-hint">
                        Starts {formatUtcSeconds(dates.validFrom)}. Use this mix before {formatUtcSeconds(dates.validUntil)}.
                        {!dateError && (selected.length !== session.sources.length ? ' Local files still need terms.'
                          : ' All recordings cover ' + (useAt ? 'the intended time.' : 'the license start (default).'))}
                      </p>}
                    </div>
                    <details className="ar-filters">
                      <summary>Download encrypted backup at checkout</summary>
                      <label>
                        Recovery passphrase
                        <input
                          className="sp-input"
                          type="password"
                          autoComplete="off"
                          minLength={8}
                          placeholder="At least 8 characters"
                          value={password}
                          onChange={(e) => protect(e.target.value)}
                        />
                      </label>
                      <p className="sp-field-hint">
                        Leave blank to back up later. Keep the file and passphrase separately. You still
                        need the paying wallet.
                      </p>
                      <CheckoutRecovery />
                    </details>
                    <p className="sp-field-hint">Keep this browser and the paying wallet. You can also back up your order later in Library.</p>
                  </div>
                  <div className="license-payouts">
                    <h2>Musician payouts</h2>
                    <p className="sp-field-hint">Pay once per recording, even if you repeat or layer it.</p>
                    {session.sources.map(
                      (source, i) =>
                        source.listing && (
                          <div key={source.id}>
                          <RecordingRow
                            row={source.listing}
                            count={session.clips.filter((c) => c.source === i).length}
                            price={
                              source.listing.grant.payee === account ? '0' : source.listing.grant.minPrice
                            }
                          />
                          {!source.listing.seeded && source.listing.grant.payee!==account && (wallet ?
                            <RequestPermission key={wallet.account + source.listing.id}
                              wallet={wallet} stem={originalSession.sources[i]!.listing!} index={i} session={originalSession}
                              licensing={licensing} expanded={requestStem===source.listing.id}
                              applied={activeOffers.some(p=>p.stemId===source.listing!.id)}
                              apply={row=>{
                                if (row?.response) totalStroops(selected.map((stem, slot) =>
                                  stem.id === row.stemId ? row.response!.price : prices[slot]!))
                                setConfirmed(undefined)
                                setPermissions(prev=>[...prev.filter(p=>p.stemId!==source.listing!.id),...(row?[row]:[])])
                              }}/> : (
                            <div className="perm-connect-row">
                              <button type="button" className={secondary} onClick={()=>setPickerOpen(true)}>
                                <IconWallet size={14} />
                                Connect to request permission
                              </button>
                            </div>
                          ))}
                          </div>
                        ),
                    )}
                    <PayoutTotal amounts={prices.map((priceStroops, slot) => ({ slot, priceStroops }))} total={mixedAssets ? undefined : total}
                      assetSymbol={orderAssetSymbol}
                      label={wallets + (wallets === 1 ? ' payout wallet' : ' payout wallets') + ' · Before fees'} />
                    {issue ? (
                      <div className="sp-alert sp-alert-fail license-blocker" role="alert" id="license-blocker">
                        <strong>Confirmation blocked</strong>
                        {issue}
                      </div>
                    ) : !ready && (
                      <p className="sp-field-hint" id="license-blocker">Enter a client and campaign or import a brief to enable confirmation.</p>
                    )}
                    {orderAssetSymbol === 'USDC' && !mixedAssets && (
                      <p className="sp-alert sp-alert-warn" role="note">
                        USDC payouts require an authorized USDC trustline and sufficient USDC balance. Unfunded classic G-accounts cannot be created with USDC; transaction fees remain in XLM.
                      </p>
                    )}
                    <label className="ar-consent">
                      <input
                        type="checkbox"
                        disabled={!ready || !!issue}
                        aria-describedby={!ready || issue ? 'license-blocker' : undefined}
                        checked={confirmed === licensing}
                        onChange={(e) => setConfirmed(e.target.checked ? licensing : undefined)}
                      />
                      I confirm the campaign and recipient for this mix.
                    </label>
                    <div className="license-action">
                      {pending ? (
                        <button className={secondary} onClick={() => open('orders')}>
                          Check pending order
                        </button>
                      ) : !wallet ? (
                        connect
                      ) : (
                        <button
                          className={primary}
                          disabled={busy || !!issue || !ready || confirmed !== licensing || (!!password && password.length < 8)}
                          onClick={() =>
                            void run(
                              () => checkout(originalSession, wallet, licensing, projectId, password, activeOffers),
                              'Checking permissions and preparing the wallet request…',
                              true,
                            )
                          }
                        >
                          License mix for {formatAssetAmount(total, orderAssetSymbol)} Testnet {orderAssetSymbol}
                        </button>
                      )}
                    </div>
                    <p className="sp-field-hint">One Stellar Testnet transaction. Then approve each original and sign the final mix.</p>
                  </div>
                </div>
              )}
              {screen === 'preparing' && currentOrder && (
                <DeliveryProgress order={currentOrder} step={step} busy={busy}
                  resume={() => void run(() => exportOrder(currentOrder), 'Checking saved order…', true)} />
              )}
              {screen === 'delivery' && files && (
                <>
                  <EditionPanel master={files.master} current={files.files} key={files.master.txHash}
                    restore={() => { setHandoff(undefined); deliver({ ...files, files: files.master }) }}
                    sign={(bytes, format) => void run(async () => {
                      const cut = await files.master.signCut(bytes, format, wallet!)
                      setHandoff(undefined)
                      deliver({ ...files, files: { ...cut, signCut: files.master.signCut } })
                    }, 'Signing and verifying this edition…')} />
                  <MixDownloads key={files.files.saved.editionDigest}
                    reference={files.files === files.master && picture && matchesScore(session, files.files.saved) && (
                      <div className="picture-delivery">
                        <div className="picture-delivery-head">
                          <h3>Local reference</h3>
                          <span className="picture-delivery-tag">Unverified · Local only</span>
                        </div>
                        <p>Verify the licensed WAV with its evidence backup. The original video and cue sheet are unverified and stay outside the delivery ZIP and client link.</p>
                        <div className="picture-delivery-actions">
                          <a className={secondary} href={picture.url} download={picture.file.name}>
                            <IconDownload size={14} />
                            Save reference video
                          </a>
                          <button className={secondary} onClick={() => exportCues(session, picture, projectName, files.files.saved)}>
                            <IconDownload size={14} />
                            Export cue sheet
                          </button>
                        </div>
                      </div>
                    )}
                    label={files.label}
                    files={files.files}
                    link={handoff}
                    publish={(input) =>
                      void run(async () => {
                        const sourceProject = orders.find(o => o.txHash === files.files.txHash)?.projectId
                        const result = await createReviewLink(wallet!, {
                          ...input, versions: input.versions.map(v => sourceProject ? { ...v, sourceProject } : v),
                        })
                        setHandoff(result)
                      }, 'Verifying the master, originals and ledger evidence…')
                    }
                    revoke={() =>
                      void run(async () => {
                        if (handoff) await revokeReviewLink(wallet!, handoff.id)
                        setHandoff(undefined)
                      }, 'Revoking access…')
                    }
                  />
                </>
              )}
            </LicenseScreen>
          )) || (showPublishPage && (() => {
            const pubSteps: Array<{ id: PublishStage | 'listed'; label: string }> = [
              { id: 'audio', label: 'Audio' },
              { id: 'details', label: 'Details' },
              { id: 'terms', label: 'Rights & terms' },
              { id: 'listed', label: 'Listed' },
            ]
            const pubCurrent = panel === 'published' ? 3 : pubSteps.findIndex((s) => s.id === pubStage)
            const pubTitle =
              panel === 'published'
                ? 'Recording listed'
                : pubStage === 'details'
                  ? 'Release details & pricing'
                  : pubStage === 'terms'
                    ? 'Rights & agreement'
                    : 'Publish a recording'
            return (
              <section className="pub-page" aria-label="Publish recording">
                <StudioHeading
                  title={pubTitle}
                  headingRef={pubHeadingRef}
                  actions={
                    <div className="library-recovery-tools">
                      <a className={secondary} href="#dashboard">Dashboard</a>
                      <a className={secondary} href="#studio">Back to studio</a>
                    </div>
                  }
                >
                  <ol className="license-path pub-path" aria-label="Publishing progress">
                    {pubSteps.map((step, index) => (
                      <li key={step.id} aria-current={index === pubCurrent ? 'step' : undefined}>
                        {index < pubCurrent && step.id !== 'listed' && panel !== 'published' ? (
                          <button
                            type="button"
                            className="pub-path-btn"
                            disabled={busy}
                            onClick={() => setPubStage(step.id as PublishStage)}
                          >
                            <IconCheck size={14} />
                            {step.label}
                          </button>
                        ) : (
                          <>
                            {index < pubCurrent && <IconCheck size={14} />}
                            {step.label}
                          </>
                        )}
                      </li>
                    ))}
                  </ol>
                </StudioHeading>
                <div className="pub-feedback">
                  {message && <p role="status">{message}</p>}
                  {(error || walletError) && (
                    <p ref={publishAlert} role="alert" className="sp-alert sp-alert-fail">
                      {error || walletError}
                    </p>
                  )}
                </div>
                {panel === 'published' ? (
                  <div className="pub-published">
                    <div className="pub-success-banner">
                      <div className="pub-success-copy">
                        <IconShieldCheck size={20} />
                        <div>
                          <strong>{published || 'Your signed recording is listed.'}</strong>
                          <span>Available in the catalog and ready to add to a Studio mix.</span>
                        </div>
                      </div>
                      <div className="pub-success-actions">
                        <button
                          type="button"
                          className={primary}
                          onClick={() => {
                            setPanel(undefined)
                            location.replace('#studio')
                          }}
                        >
                          Back to mix
                        </button>
                        <button
                          type="button"
                          className={secondary}
                          onClick={() => {
                            confirm('')
                            setPubStage('audio')
                            setPanel('publish')
                          }}
                        >
                          Publish another
                        </button>
                        <a className={secondary} href="#dashboard">Open dashboard</a>
                      </div>
                    </div>
                    <div className="pub-published-catalog">
                      <Catalog
                        rows={candidates}
                        account={account}
                        selected={selected}
                        loading={busy || !project.ready}
                        reload={refresh}
                        add={(row) =>
                          void run(
                            async () => {
                              const recording = await preview(row)
                              if (target === undefined) await add(recording)
                              else {
                                replace(target, recording)
                                replaceAt(undefined)
                                setLocal(undefined)
                                setPanel(undefined)
                                location.replace('#studio')
                              }
                            },
                            'Adding ' + row.title + '…',
                          )
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <div inert={busy} aria-busy={busy}>
                    <PublishRecording
                      layout="page"
                      stage={pubStage}
                      onStageChange={setPubStage}
                      original={local}
                      required={required}
                      walletAccount={wallet?.account}
                      onConnectWallet={() => setPickerOpen(true)}
                      submit={(form, file) => submit(form, required, file)}
                      action={
                        wallet ? (
                          <button className={primary} type="submit">
                            Sign and publish
                          </button>
                        ) : (
                          connect
                        )
                      }
                    />
                  </div>
                )}
              </section>
            )
          })()),
          panelOpen: !!panel,
          offers: activeOffers,
          review: () => open('review'),
          share: (
            <button
              className={secondary}
              onClick={() => {
                share(undefined)
                open('share')
              }}
            >
              Client review
            </button>
          ),
          repair: (i) => {
            const source = session.sources[i]!
            const restricted = editRights.filter(([bit]) => missing(i) & bit)
            return (
              <div className="ar-repair">
                <span>
                  {source.purchase ? 'Supervisor purchase · ' + source.purchase.artist : !source.listing
                    ? 'Private draft only. Register or replace this recording to license the mix.'
                    : restricted.length
                      ? 'Restricted edits · Reset changes, request permission where available or find a compatible recording.'
                      : 'Catalog preview · ' + source.listing.artistName}
                </span>
                {source.listing && !source.listing.seeded && source.listing.grant.payee!==account &&
                  <button type="button" className={secondary} onClick={()=>{
                    open('review')
                    setRequestStem(source.listing!.id)
                  }}>Request permission</button>}
                {restricted.map(([bit, label]) => (
                  <button
                    key={bit}
                    className={secondary}
                    onClick={() => {
                      const next = resetEdit(session, i, bit)
                      update(
                        next,
                        next.clips.findIndex((c) => c.source === i),
                      )
                    }}
                  >
                    Reset {label}
                  </button>
                ))}
                {!source.listing && !source.purchase && (
                  <button
                    className={secondary}
                    onClick={(event) => {
                      trigger.current = event.currentTarget
                      replaceAt(i)
                      setLocal(original(source))
                      location.hash = '#publish'
                    }}
                  >
                    Register as mine
                  </button>
                )}
                <button
                  className={secondary}
                  onClick={() => {
                    replaceAt(i)
                    open('browse')
                    void refresh()
                  }}
                >
                  Find compatible
                </button>
              </div>
            )
          },
          actions: (
            <>
              {purchased&&<button className={secondary} disabled={busy} onClick={(event)=>{trigger.current = event.currentTarget; void run(()=>exportOrder(purchased),'Checking saved order…',true)}}>{workingDifference({session,licensing},purchased)} · Open purchase</button>}
              {account && (
                <button className={secondary} disabled={busy} onClick={() => open('orders')}>
                  <IconFolder size={15} />
                  {pending ? 'Pending order' : 'Orders'} · {orders.length}
                </button>
              )}
              {account && (
                <button className={secondary} disabled={busy} onClick={() => open('activity')}>
                  Review inbox
                </button>
              )}
              {files && (
                <button className={secondary} onClick={() => open('delivery')}>
                  <IconShieldCheck size={15} />
                  Licensed export
                </button>
              )}
              <button
                ref={publisher}
                className={secondary}
                disabled={busy}
                onClick={() => {
                  replaceAt(undefined)
                  setLocal(undefined)
                  trigger.current = publisher.current
                  location.hash = '#publish'
                }}
              >
                <IconUpload size={15} />
                Publish recording
              </button>
            </>
          ),
          browse: (
            <button
              className={session.sources.length ? secondary : primary}
              onClick={() => {
                open('browse')
                void refresh()
              }}
            >
              <IconLayers size={16} />
              Browse recordings
            </button>
          ),
          checkout:
            selected.length > 0 ? (
              <button className={primary} onClick={() => open('review')}>
                Review licenses · {mixedAssets ? 'Mixed currencies' : `${formatAssetAmount(total, orderAssetSymbol)}\u00a0${orderAssetSymbol}`}
              </button>
            ) : null,
          dialogs: (
            <>
              {!panel && error && <p role="alert">{error}</p>}
              <Dialog.Root
                open={active && !!modal}
                onOpenChange={(show) => {
                  if (!show && !busy) {
                    setPanel(undefined)
                    protect('')
                    replaceAt(undefined)
                    setLocal(undefined)
                    report('')
                    if (browsing) location.replace('#marketplace')
                    else if (publish || requested !== null || procurement !== null) location.replace('#studio')
                  }
                }}
              >
                <Dialog.Portal>
                  <Dialog.Overlay className="scrim" />
                  <Dialog.Content
                    className="inspector inspector-wide ar-dialog"
                    onCloseAutoFocus={(e) => {
                      e.preventDefault()
                      if (active && !location.hash.startsWith('#marketplace'))
                        (trigger.current?.isConnected
                          ? trigger.current
                          : document.querySelector<HTMLElement>('.ar-import button')
                        )?.focus()
                    }}
                  >
                    {modal && (
                      <>
                        <div className="sp-modal-head">
                          <div>
                            <Dialog.Title>{procurement !== null ? 'Review Supervisor request' : browsing ? 'Add to Studio' : panels[modal][0]}</Dialog.Title>
                            <Dialog.Description>{procurement !== null
                              ? 'Check the requested recordings and terms before signing with your wallet.'
                              : browsing
                              ? <>Add previews to <strong>{projectName || 'Untitled mix'}</strong> or start a new project.</>
                              : panels[modal][1]}</Dialog.Description>
                          </div>
                          <Dialog.Close
                            className="fc-btn fc-btn-ghost fc-btn-sm fc-btn-icon"
                            disabled={busy}
                            aria-label="Close"
                          >
                            <IconX size={17} />
                          </Dialog.Close>
                        </div>
                        <div inert={busy} aria-busy={busy} className="ar-panel">
                          {panel === 'activity' && (activity || connect)}
                          {panel === 'share' &&
                            (!wallet ? (
                              connect
                            ) : (
                              <>
                                <div className="ar-project-title">
                                  <Overview session={session} />
                                  <div className="ar-track">
                                    <strong>{projectName}</strong>
                                    <span>
                                      {session.tracks.length} {session.tracks.length === 1 ? 'channel' : 'channels'}{' '}
                                      · {(duration(session) / 48000).toFixed(2)} s · Private draft
                                    </span>
                                  </div>
                                </div>
                                <p>
                                  Share only with permission. This uploads the stereo draft, including local tracks,
                                  for 72 hours. The review excludes private backups and licenses.
                                </p>
                                {!link?<PreviewPermission allowed={previewAllowed} set={permit}/>:<p>Decision export · {previewAllowed?"Receipt and approved preview":"Receipt only"}</p>}
{!link ? (
                                  <button
                                    className={primary}
                                    disabled={!draft}
                                    onClick={() =>
                                      void run(async () => {
                                        const wav = await (await fetch(draft)).blob()
                                        const recipeHex = hex(pack(session).recipe)
                                        const history=await list()
                                        const root=history.find(r=>r.id===projectId)
                                        const version=history.find(r=>r.parent===projectId&&r.id===root?.sourceVersion)
                                        const identity=draftIdentity({ licensing, session })
                                        const sourceVersion=version&&draftIdentity(version)===identity?version.id:undefined
                                        const result = await createReviewLink(wallet, {
                                          projectTitle: projectName.trim() || 'Untitled mix',
                                          campaignLabel: brief?.label ?? campaign,
                                          previewAllowed,expiresInHours: 72,
                                          versions: [
                                            {
                                              sourceProject: projectId,
                                              ...(sourceVersion?{sourceVersion}:{}),draftDigest: identity,
                                              versionNumber: 1,
                                              label: (projectName.trim() || 'Draft').slice(0, 80),
                                              notes: 'Studio listening draft',
                                              recipeHex,
                                              durationSeconds: duration(session) / 48000,
                                              wav,
                                            },
                                          ],
                                        })
                                        share(result)
                                      }, 'Authorizing review…')
                                    }
                                  >
                                    Create private link
                                  </button>
                                ) : (
                                  <label>
                                    Private link
                                    <input
                                      className="sp-input"
                                      readOnly
                                      onFocus={(e) => e.target.select()}
                                      value={location.origin + '/#review/' + link.token}
                                    />
                                  </label>
                                )}
                                {activity}
                              </>
                            ))}
                          {panel === 'browse' && (
                            <>
                              {procurement !== null && !manual && (
                                <p role="alert">This request is unavailable in this tab. Reopen it from Supervisor.</p>
                              )}
                              {manual && !busy && !complete && (
                                <p className="sp-alert sp-alert-warn" role="alert">The requested recordings or terms are unavailable. Return to Supervisor to review the request.</p>
                              )}
                              {manual && <ManualReviewDetails handoff={manual} />}
                              {published && <p role="status">{published}</p>}
                              {target !== undefined && (
                                <p>
                                  Replace {session.sources[target]?.name} while keeping all clip positions and
                                  channel settings. Only recordings that fit these edits are shown.
                                </p>
                              )}
                              {(procurement === null || complete) && <Catalog
                                rows={manual ? requestedRows : requestedRecording ? candidates.filter(r => r.id === requestedRecording) : candidates}
                                account={account}
                                selected={selected.filter((s) => s !== session.sources[target ?? -1]?.listing)}
                                loading={busy || !project.ready}
                                reload={refresh}
                                start={browsing ? row => void run(async () => {
                                  const source = await preview(row)
                                  await newProject({
                                    sources: [source], tracks: [channel()],
                                    clips: [{ source: 0, track: 0, from: 0, to: source.frames, start: 0 }],
                                  }, row.title)
                                  setPanel(undefined)
                                  location.replace('#studio')
                                }, 'Starting a new project…') : undefined}
                                add={(row) =>
                                  void run(
                                    async () => {
                                      const recording = await preview(row)
                                      if (target === undefined) await add(recording)
                                      else {
                                        replace(target, recording)
                                        replaceAt(undefined)
                                        setLocal(undefined)
                                        setPanel(undefined)
                                        return
                                      }
                                      if (requestedRecording) {
                                        setPanel(undefined)
                                        location.replace('#studio')
                                      }
                                    },
                                    'Adding ' + row.title + '…',
                                  )
                                }
                              />}
                              <div className="ar-total">
                                {procurement !== null ? <span>{complete ? 'Review the signed terms before payment.' : 'No payment sent'}</span> : <span>
                                  {selected.length} of 16 recordings · {mixedAssets ? 'Mixed currencies' : `${formatAssetAmount(total, orderAssetSymbol)} ${orderAssetSymbol} before fees`}
                                </span>}
                                {procurement !== null ? inMix ? (
                                  <button className={primary} onClick={() => {
                                    open('review')
                                    if (manual?.privateOffer) setRequestStem(requestedRows[0]?.id)
                                  }}>Review license</button>
                                ) : otherSources ? (
                                  <button className={primary} disabled={busy} onClick={() => void run(async () => {
                                    const sources = []
                                    for (const row of requestedRows) sources.push(await preview(row))
                                    await newProject({
                                      sources, tracks: sources.map(() => channel()),
                                      clips: sources.map((source, i) => ({ source: i, track: i, from: 0, to: source.frames, start: 0 })),
                                    }, requestedRows.map(r => r.title).join(' / ').slice(0, 70))
                                  }, 'Starting a new project…')}>Start a separate mix</button>
                                ) : <a className={secondary} href="#supervisor">Return to Supervisor</a>
                                : browsing ? <button className={primary} onClick={() => {
                                  setPanel(undefined)
                                  location.replace('#studio')
                                }}>Open mix</button> : <Dialog.Close className={primary}>Back to mix</Dialog.Close>}
                              </div>
                            </>
                          )}
                          {panel === 'orders' && !account && connect}
                          {panel === 'orders' && account && (
                            <MixRecovery
                              key={account}
                              account={account}
                              orders={orders}
                              refresh={async () => save(await history(account))}
                            />
                          )}
                          {panel === 'orders' && (
                            <Orders
                              orders={sorted}
                              renew={startRenew}
                              check={(order) => void run(() => exportOrder(order), 'Checking saved order…', true)}
                            />
                          )}

                        </div>
                        {message && <p role="status">{message}</p>}
                        {(error || walletError) && (
                          <p role="alert" className="sp-alert sp-alert-fail">
                            {error || walletError}
                          </p>
                        )}
                      </>
                    )}
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </>
          ),
        }
      }}
    /></>
  )
}
