import { PreviewPermission } from '@stemproof/ui'
import { workingDifference, draftIdentity, versionStatus } from './timeline/versionStatus'
import { Overview } from './timeline/Overview'
import { Activity } from './workspace/Activity'
import { duration, pack } from './audio/arrange'
import { createReviewLink, listProducerReviews, hex, revokeReviewLink } from './catalog/api'
import { type ProducerReview, type ReviewLink } from '@stemproof/ui'
import { DeliveryStatus, unixSecondsToUtcInput, utcInputToUnixSeconds } from '@stemproof/ui'
import { list, original, type Licensing } from './timeline/projects'
import { renewMix, editRights, requiredEdits, resetEdit } from './catalog/arrangement'
import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  IconFolder,
  IconLayers,
  IconShieldCheck,
  IconUpload,
  IconWallet,
  IconX,
  formatUtcSeconds,
} from '@stemproof/ui'
import Arrangement from './Arrangement'
import { CheckoutRecovery, useWallet } from './wallet/WalletContext'
import {
  collect,
  history,
  licenseWindow,
  listings,
  preview,
  publishRecording,
  purchaseMix,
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
  type Delivery,
} from './catalog/MixLicense'
import { formatXlm, totalStroops } from './orders/money'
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
  review: ['Review licenses', 'Each recording is charged once, even when you repeat or layer it.'],
  publish: [
    'Publish a recording',
    'Your filename becomes the title. The preview, price, agreement and payout address will be public.',
  ],
  orders: [
    'Multitrack orders',
    'Orders for this wallet in this browser. If the receipt is pending, check again in a few minutes.',
  ],
  delivery: [
    'Licensed export',
    'Keep the backup private. Check the policy and validators against a trusted source.',
  ],
}
type Panel = keyof typeof panels

export default function LicensedMix({ active, publish }: { active: boolean; publish: boolean }) {
  const { wallet, setPickerOpen, busy: connecting, error: walletError } = useWallet()
  const [reviews, inbox] = useState<ProducerReview[]>([])
  const [previewAllowed,permit]=useState(false)
  const [link, share] = useState<ReviewLink>()
  const [target, replaceAt] = useState<number>()
  const [local, setLocal] = useState<File>()
  const [rows, show] = useState<Listing[]>([])
  const [saved, save] = useState<Saved[]>([])
  const [confirmed, setConfirmed] = useState<Licensing>()
  const [password, protect] = useState('')
  const [panel, setPanel] = useState<Panel>()
  const [busy, wait] = useState(false)
  const [message, status] = useState('')
  const [error, report] = useState('')
  const [handoff, setHandoff] = useState<ReviewLink>()
  const [delivery, deliver] = useState<{ account: string; label: string; files: Delivery }>()
  const trigger = useRef<HTMLElement | null>(null)
  const publisher = useRef<HTMLButtonElement>(null)
  const [published, confirm] = useState('')
  const account = wallet?.account
  const orders = saved.filter((s) => s.account === account)
  const requested = new URLSearchParams(location.hash.split('?')[1]).get('orders')
  const sorted = orders.slice().sort((a, b) => Number(b.txHash === requested) - Number(a.txHash === requested))
  const pending = orders.some((s) => s.state === 'pending')
  useEffect(() => {
    if (active && publish) {
      trigger.current = publisher.current
      setPanel('publish')
    } else if (active && location.hash.includes('&orders')) setPanel('orders')
    else if (active && location.hash.includes('&browse')) {
      setPanel('browse')
      void refresh()
    } else if (!active) {
      protect('')
      setPanel(undefined)
      replaceAt(undefined)
      setLocal(undefined)
    }
  }, [active, publish])
  useEffect(() => {
    let current = true
    save([])
    inbox([])
    setConfirmed(undefined)
    share(undefined)
    protect('')
    deliver(undefined)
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
    setConfirmed(undefined)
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
    try {
      await task()
    } catch (e) {
      report(e instanceof Error ? e.message : 'Unable to verify this request. Check permissions and the order.')
    } finally {
      if (refreshOrders && account)
        await history(account)
          .then(save)
          .catch(() => report('Cannot read saved orders in this browser.'))
      status('')
      wait(false)
    }
  }
  const refresh = () => run(async () => show(await listings()), 'Checking catalog signatures…')
  async function exportOrder(order: Saved) {
    const files = await collect(order, wallet!, status)
    setHandoff(undefined)
    deliver({ account: order.account, label: order.brief.label, files })
    setPanel('delivery')
  }
  function submit(form: HTMLFormElement, required: number) {
    const data = new FormData(form)
    void run(async () => {
      const allowed = data.getAll('rights').reduce<number>((f, n) => f | Number(n), 3)
      if (required & ~allowed)
        throw Error(
          'This arrangement uses edits outside the proposed grant. Adjust the mix or select the permissions you want to grant before publishing.',
        )
      await publishRecording(
        local ?? (data.get('wav') as File),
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
      )
      setPanel('browse')
      confirm('Your signed recording is listed.')
      show([])
      status('Recording published. Refreshing catalog…')
      show(await listings())
    }, 'Preparing your recording for signature…')
  }
  if (location.protocol === 'file:') return <Arrangement active={active} />
  const connect = (
    <button className={primary} type="button" disabled={connecting} onClick={() => setPickerOpen(true)}>
      <IconWallet size={16} />
      Connect wallet
    </button>
  )
  return (
    <Arrangement
      active={active}
      versionInfo={{
        status: row => wallet ? versionStatus(row, orders, reviews) : 'Connect the paying wallet to check approval and licenses',
        refresh: wallet ? async () => {
          const [links, purchases] = await Promise.all([listProducerReviews(wallet), history(wallet.account)])
          inbox(links)
          save(purchases)
        } : undefined,
      }}
      market={(session, add, invalid, replace, update, project, draft, newProject, seek) => {
        const { id: projectId, name: projectName, licensing, setLicensing } = project
        const { client, campaign, brief } = licensing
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
        const prices = selected.map((s) => (s.grant.payee === account ? '0' : s.grant.minPrice))
        const total = totalStroops(prices)
        const dates = selected.length ? licenseWindow(selected) : undefined
        const useAt = brief?.useAt ?? licensing.useAt
        const outside = useAt ? selected.filter(({ grant }) =>
          +useAt < +grant.validFrom || +useAt >= +grant.validUntil) : []
        const issue =
          session.sources.length !== selected.length
            ? 'Remove local files or select each local clip to register or replace it.'
            : conflict >= 0
              ? session.sources[conflict]!.name + ' has restricted edits. Select its clip to resolve them.'
              : invalid
                ? 'Check your clip times before licensing.'
                : dates && +dates.validUntil <= +dates.validFrom
                  ? 'These licenses no longer overlap. Choose another recording.'
                  : dates && useAt !== undefined && (!useAt || +useAt < +dates.validFrom || +useAt >= +dates.validUntil)
                    ? outside.length ? 'The intended use falls outside the license period for ' + outside.map(s => s.title).join(', ') + '.'
                      : 'Choose an intended use time at or after the license start.'
                    : total === 0n
                      ? 'Include a paid recording from another wallet.'
                      : ''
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
        return {
          busy,
          panelOpen: !!panel,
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
                  {!source.listing
                    ? 'Private draft only. Register or replace this recording to license the mix.'
                    : restricted.length
                      ? 'Restricted edits · Reset individual changes or find a compatible recording.'
                      : 'Catalog preview · ' + source.listing.artistName}
                </span>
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
                {!source.listing && (
                  <button
                    className={secondary}
                    onClick={() => {
                      replaceAt(i)
                      setLocal(original(source))
                      open('publish')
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
              {purchased&&<button className={secondary} disabled={busy} onClick={()=>void run(()=>exportOrder(purchased),'Checking saved order…',true)}>{workingDifference({session,licensing},purchased)} · Open purchase</button>}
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
              <button ref={publisher} className={secondary} disabled={busy} onClick={() => open('publish')}>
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
                Review licenses · {formatXlm(total)}
                {'\u00a0'}XLM
              </button>
            ) : null,
          dialogs: (
            <>
              {!panel && error && <p role="alert">{error}</p>}
              <Dialog.Root
                open={active && !!panel}
                onOpenChange={(show) => {
                  if (!show && !busy) {
                    setPanel(undefined)
                    protect('')
                    replaceAt(undefined)
                    setLocal(undefined)
                    report('')
                    if (publish || /&(orders|browse)/.test(location.hash)) location.replace('#studio?mode=arrange')
                  }
                }}
              >
                <Dialog.Portal>
                  <Dialog.Overlay className="scrim" />
                  <Dialog.Content
                    className="inspector inspector-wide ar-dialog"
                    onCloseAutoFocus={(e) => {
                      e.preventDefault()
                      if (active)
                        (trigger.current?.isConnected
                          ? trigger.current
                          : document.querySelector<HTMLElement>('.ar-import button')
                        )?.focus()
                    }}
                  >
                    {panel && (
                      <>
                        <div className="sp-modal-head">
                          <div>
                            <Dialog.Title>{panels[panel][0]}</Dialog.Title>
                            <Dialog.Description>{panels[panel][1]}</Dialog.Description>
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
                                      · {duration(session) / 48000} s · Private draft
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
                                              notes: 'Multitrack listening draft',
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
                              {published && <p role="status">{published}</p>}
                              {target !== undefined && (
                                <p>
                                  Replace {session.sources[target]?.name} while keeping all clip positions and
                                  channel settings. Only recordings that fit these edits are shown.
                                </p>
                              )}
                              <Catalog
                                rows={candidates}
                                account={account}
                                selected={selected.filter((s) => s !== session.sources[target ?? -1]?.listing)}
                                loading={busy}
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
                                      }
                                    },
                                    'Adding ' + row.title + '…',
                                  )
                                }
                              />
                              <div className="ar-total">
                                <span>
                                  {selected.length} of 16 recordings · {formatXlm(total)} XLM before fees
                                </span>
                                <Dialog.Close className={primary}>Back to mix</Dialog.Close>
                              </div>
                            </>
                          )}
                          {panel === 'publish' && (
                            <PublishRecording
                              original={local}
                              required={required}
                              submit={(form) => submit(form, required)}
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
                          )}
                          {panel === 'review' && (
                            <>
                              <div className="ar-brief">
                                <div className="ar-brief-head">
                                  <strong>Campaign brief</strong>
                                  {brief ? (
                                    <button className={secondary} onClick={() => setLicensing({ ...licensing, brief: undefined })}>
                                      Remove brief
                                    </button>
                                  ) : (
                                    <label className={'ar-file ' + secondary}>
                                      <IconUpload size={15} />
                                      Import brief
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
                                  )}
                                </div>
                                {brief ? (
                                  <div className="ar-brief-ids">
                                    <p>{brief.label} · {formatUtcSeconds(brief.useAt)}</p>
                                    <p>Campaign ID <code>{brief.campaignId}</code></p>
                                    <p>Recipient ID <code>{brief.recipientId}</code></p>
                                  </div>
                                ) : (
                                  <div className="ar-fields">
                                    <label>
                                      Client
                                      <input
                                        className="sp-input"
                                        value={client}
                                        onChange={(e) => setLicensing({ ...licensing, client: e.target.value })}
                                        maxLength={55}
                                      />
                                    </label>
                                    <label>
                                      Campaign
                                      <input
                                        className="sp-input"
                                        value={campaign}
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
                                    aria-invalid={useAt !== undefined && (!useAt || +useAt < +dates.validFrom || +useAt >= +dates.validUntil)}
                                    value={unixSecondsToUtcInput(useAt)}
                                    onChange={e => setLicensing({ ...licensing, useAt: e.target.value
                                      ? utcInputToUnixSeconds(e.target.value) : undefined })} />
                                </label>}
                                {!brief && useAt && <button className={secondary} onClick={() =>
                                    setLicensing({ ...licensing, useAt: undefined })}>Use license start</button>}
                                {dates && <p role="status" className="sp-field-hint">
                                  Starts {formatUtcSeconds(dates.validFrom)}. Use this mix before {formatUtcSeconds(dates.validUntil)}.
                                  {' '}{outside.length ? 'Not covered by ' + outside.map(s => s.title).join(', ') + '.'
                                    : selected.length !== session.sources.length ? 'Local files still need terms.'
                                    : +(useAt ?? dates.validFrom) < +dates.validFrom || +(useAt ?? dates.validFrom) >= +dates.validUntil
                                      ? 'Outside the checkout window.'
                                      : 'All recordings cover ' + (useAt ? 'the intended time.' : 'the license start (default).')}
                                </p>}
                                <CheckoutRecovery />
                                <label className="ar-consent">
                                  <input
                                    type="checkbox"
                                    disabled={!ready || !!issue}
                                    checked={confirmed === licensing}
                                    onChange={(e) => setConfirmed(e.target.checked ? licensing : undefined)}
                                  />
                                  I confirm the campaign and recipient for this mix.
                                </label>

                                <p className="sp-field-hint">
                                  This browser stores your private order. Back it up in Library before switching
                                  devices. Delivery needs one approval per original and one edition signature.
                                </p>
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
                                </details>
                                {issue && (
                                  <p className="sp-alert" role="alert">
                                    {issue}
                                  </p>
                                )}
                              </div>
                              {session.sources.map(
                                (source, i) =>
                                  source.listing && (
                                    <RecordingRow
                                      key={source.id}
                                      row={source.listing}
                                      count={session.clips.filter((c) => c.source === i).length}
                                      price={
                                        source.listing.grant.payee === account ? '0' : source.listing.grant.minPrice
                                      }
                                    />
                                  ),
                              )}
                              <div className="ar-total">
                                <span>
                                  {selected.length} {selected.length === 1 ? 'recording' : 'recordings'} ·{' '}
                                  {
                                    new Set(
                                      selected.filter((s) => s.grant.payee !== account).map((s) => s.grant.payee),
                                    ).size
                                  }{' '}
                                  payout wallets · {formatXlm(total)} XLM before fees
                                  {dates && (
                                    <small>Ends {new Date(+dates.validUntil * 1000).toLocaleString()} local</small>
                                  )}
                                </span>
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
                                        async () => {
                                          const order = await purchaseMix(
                                            session,
                                            wallet,
                                            licensing,
                                            projectId,
                                            password,
                                          )
                                          protect('')
                                          setPanel('orders')
                                          status('Checking payment. Keep this browser for recovery.')
                                          await exportOrder(order)
                                        },
                                        'Checking permissions and preparing the wallet request…',
                                        true,
                                      )
                                    }
                                  >
                                    License mix for {formatXlm(total)} Testnet XLM
                                  </button>
                                )}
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
                              renew={(order) =>
                                void run(async () => {
                                  await newProject(await renewMix(order), order.brief.label + ' · New campaign')
                                  setPanel(undefined)
                                }, 'Checking current terms and loading previews…')
                              }
                              check={(order) => void run(() => exportOrder(order), 'Checking saved order…', true)}
                            />
                          )}
                          {panel === 'delivery' && files && (
                            <>
                              <h3>{files.label}</h3>
                              <MixDownloads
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
    />
  )
}
