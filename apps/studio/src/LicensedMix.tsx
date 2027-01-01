import { useEffect, useRef, useState } from 'react'
import {
  DeliveryStatus,
  Dialog,
  IconDownload,
  IconFolder,
  IconLayers,
  IconShieldCheck,
  IconUpload,
  IconWallet,
  IconX,
  type ProducerReview,
  type ReviewLink,
} from '@stemproof/ui'
import type { Permission } from '../../../packages/stellar/src/permission'
import Arrangement from './Arrangement'
import { channel, duration, pack } from './audio/arrange'
import { createReviewLink, hex, listProducerReviews, revokeReviewLink } from './catalog/api'
import {
  applyPermission,
  editRights,
  history,
  listings,
  preview,
  publishRecording,
  renewMix,
  requiredEdits,
  resetEdit,
  type Listing,
  type Saved,
} from './catalog/arrangement'
import { EditionPanel } from './catalog/EditionPanel'
import { DeliveryProgress, LicenseScreen } from './catalog/LicenseScreen'
import { MixBrowsePanel } from './catalog/MixBrowsePanel'
import { MixDownloads, MixRecovery, Orders, type PublishStage } from './catalog/MixLicense'
import { evaluateMixLicense } from './catalog/mixLicenseChecks'
import { MixLicenseReview } from './catalog/MixLicenseReview'
import { MixSharePanel } from './catalog/MixSharePanel'
import { PublishPage } from './catalog/PublishPage'
import { useOrderDelivery } from './catalog/useOrderDelivery'
import { useSignatureUnlock } from './catalog/useSignatureUnlock'
import { formatAssetAmount } from './orders/money'
import { loadManualReview } from './supervisor/manualReview'
import { Supervisor } from './supervisor/Supervisor'
import { list, original, type Licensing } from './timeline/projects'
import { exportCues, matchesScore } from './timeline/score'
import { draftIdentity, versionStatus, workingDifference } from './timeline/versionStatus'
import { useWallet } from './wallet/WalletContext'
import { Activity } from './workspace/Activity'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary'
const panels = {
  activity: [
    'Review inbox',
    'Feedback and access across projects for your connected wallet. Timestamps refer to the shared version.',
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

export default function LicensedMix({ supervising, active, publish, browsing, showOrders, syncPending, onProject, onSelection }: {
  active: boolean
  supervising?: boolean
  browsing: boolean
  publish: boolean
  showOrders?: boolean
  syncPending?: boolean
  onProject: (project: { id: string; name: string }) => void
  onSelection: (ids: string[]) => void
}) {
  const { wallet, setPickerOpen, busy: connecting, error: walletError, refreshBalance } = useWallet()
  const [reviews, inbox] = useState<ProducerReview[]>([])
  const [reviewsLoaded, setReviewsLoaded] = useState(false)
  const reviewsRequestRef = useRef(0)
  const accountRef = useRef<string | undefined>(undefined)
  const [previewAllowed, permit] = useState(false)
  const [link, share] = useState<ReviewLink>()
  const [target, replaceAt] = useState<number>()
  const [local, setLocal] = useState<File>()
  const [rows, show] = useState<Listing[]>([])
  const [saved, save] = useState<Saved[]>([])
  const [permissions, setPermissions] = useState<Permission[]>([])
  const [requestStem, setRequestStem] = useState<string>()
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
  accountRef.current = account
  const orders = saved.filter((s) => s.account === account)
  const params = new URLSearchParams(location.hash.split('?')[1])
  const requestedRecording = browsing && params.get('browse')
  const procurement = active && !supervising && !publish && !browsing ? params.get('procurement') : null
  const manual = procurement === null ? null : loadManualReview(procurement)
  const requested = params.get('orders')
  const ordersOpen = Boolean(showOrders) || requested !== null
  const renewRequested = params.get('renew') === '1' ? requested : null
  const renewRef = useRef<((order: Saved) => void) | undefined>(undefined)
  const handledRenew = useRef<string | null>(null)
  const openRequested = params.get('open') === '1' && !renewRequested ? requested : null
  const openRef = useRef<((order: Saved) => void) | undefined>(undefined)
  const handledOpen = useRef<string | null>(null)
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
    if (!openRequested) {
      handledOpen.current = null
      return
    }
    if (!active || !account || busy || handledOpen.current === openRequested) return
    const order = orders.find((o) => o.txHash === openRequested && o.state !== 'failed')
    if (!order || !openRef.current) return
    handledOpen.current = openRequested
    window.history.replaceState(window.history.state, '', '#studio?orders=' + order.txHash)
    openRef.current(order)
  }, [active, account, busy, orders, openRequested])

  useEffect(() => {
    return () => deliveryTask.current?.abort()
  }, [account, active, publish, browsing, ordersOpen, requested, requestedRecording])

  useEffect(() => {
    if (active && publish) {
      trigger.current ??= publisher.current
      setPubStage('audio')
      setPanel('publish')
    } else if (active && ordersOpen) open('orders')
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
  }, [active, publish, browsing, ordersOpen, requested, requestedRecording, supervising, procurement])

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
    reviewsRequestRef.current += 1
    save([])
    inbox([])
    setReviewsLoaded(false)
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
      if (failure) report(failure)
      status('')
      wait(false)
    }
  }

  const refreshReviews = (activeWallet: NonNullable<typeof wallet>) => {
    const req = ++reviewsRequestRef.current
    const reqAccount = activeWallet.account
    return run(async () => {
      const result = await listProducerReviews(activeWallet)
      if (reviewsRequestRef.current !== req || accountRef.current !== reqAccount) return
      inbox(result)
      setReviewsLoaded(true)
    }, 'Checking activity…')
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
      active={active && !syncPending}
      versionInfo={{
        status: row => wallet ? versionStatus(row, orders, reviews) : 'Connect the paying wallet to check approval and licenses',
        refresh: wallet ? async () => {
          const req = ++reviewsRequestRef.current
          const reqAccount = wallet.account
          const [links, purchases] = await Promise.all([listProducerReviews(wallet), history(wallet.account)])
          if (accountRef.current !== reqAccount) return
          if (reviewsRequestRef.current === req) {
            inbox(links)
            setReviewsLoaded(true)
          }
          save(purchases)
        } : undefined,
      }}
      market={(originalSession, add, invalid, replace, update, project, draft, newProject, seek, picture) => {
        const { id: projectId, name: projectName, licensing, setLicensing } = project
        const { client, campaign, brief } = licensing
        const scope = brief ?? licensing.ids
        const label = brief?.label ?? client.trim() + ' / ' + campaign.trim()
        const activeOffers = permissions.filter(p => p.buyer === account && scope?.campaignId === p.campaignId &&
          scope.recipientId === p.recipientId && label === p.label)
        const session = panel === 'review' && account && activeOffers.length ? {
          ...originalSession,
          sources: originalSession.sources.map(source => {
            const permission = activeOffers.find(p => p.stemId === source.listing?.id)
            return permission && source.listing ? { ...source, listing: applyPermission(source.listing, permission, account, licensing) } : source
          }),
        } : originalSession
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

        const check = evaluateMixLicense({
          originalSession, session, candidates, manual, account, licensing, activeOffers, invalid,
        })
        const {
          missing, selected, requestedRows, complete, otherSources, inMix,
          mixedAssets, orderAssetSymbol, prices, total, dates, useAt, outside,
          dateError, dateReason, issue, wallets,
        } = check

        const startRenew = (order: Saved) => {
          if (syncPending) {
            report('Resolve workspace sync in Studio before renewing a mix into a project.')
            return
          }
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
        }
        renewRef.current = startRenew
        openRef.current = (order: Saved) => {
          void run(() => exportOrder(order), 'Checking saved order…', true)
        }
        const purchased = orders.filter(o => o.state === 'settled' && o.projectId === projectId).sort((a, b) => b.created - a.created)[0]
        const ready = brief || (campaign.trim() && client.trim())
        const activity = wallet && (
          <>
            <button
              className={secondary}
              disabled={busy}
              onClick={() => void refreshReviews(wallet)}
            >
              Refresh review activity
            </button>
            {reviewsLoaded && !reviews.length && !busy && !error && (
              <p className="sp-field-hint">No review links for this wallet yet.</p>
            )}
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
                      ? (seconds) => { setPanel(undefined); seek(seconds) }
                      : undefined
                  }
                />
                {!r.revoked && (
                  <button
                    className={secondary}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await revokeReviewLink(wallet, r.id)
                        if (link?.id === r.id) share(undefined)
                        if (handoff?.id === r.id) setHandoff(undefined)
                        inbox((current) => current.map((item) => (item.id === r.id ? { ...item, revoked: true } : item)))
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

        const addCandidate = (row: Listing) => {
          if (syncPending) {
            report('Resolve workspace sync in Studio before adding recordings to a project.')
            return
          }
          void run(async () => {
            const recording = await preview(row)
            if (target === undefined) await add(recording)
            else {
              replace(target, recording)
              replaceAt(undefined)
              setLocal(undefined)
              setPanel(undefined)
              if (showPublishPage) location.replace('#studio')
              return
            }
            if (requestedRecording) {
              setPanel(undefined)
              location.replace('#studio')
            }
          }, 'Adding ' + row.title + '…')
        }

        return {
          busy,
          screen: (active && screen && (
            <LicenseScreen
              stage={screen}
              busy={busy}
              message={message}
              error={error || walletError}
              canPause={screen === 'preparing' && step === 'receipt'}
              nextCheck={nextCheck}
              back={() => {
                deliveryTask.current?.abort()
                setPanel(undefined)
                protect('')
                report('')
                if (supervising || ordersOpen || procurement !== null) location.replace('#studio')
                requestAnimationFrame(() => trigger.current?.focus())
              }}
            >
              {screen === 'review' && (
                <MixLicenseReview
                  manual={manual}
                  originalSession={originalSession}
                  session={session}
                  projectName={projectName}
                  licensing={licensing}
                  setLicensing={setLicensing}
                  selected={selected}
                  prices={prices}
                  total={total}
                  mixedAssets={mixedAssets}
                  orderAssetSymbol={orderAssetSymbol}
                  dates={dates}
                  useAt={useAt}
                  outside={outside}
                  dateError={dateError}
                  dateReason={dateReason}
                  wallets={wallets}
                  issue={issue}
                  ready={Boolean(ready)}
                  pending={pending}
                  busy={busy}
                  wallet={wallet}
                  account={account}
                  connect={connect}
                  password={password}
                  setPassword={protect}
                  confirmed={confirmed}
                  setConfirmed={setConfirmed}
                  requestStem={requestStem}
                  activeOffers={activeOffers}
                  onSetPermissions={setPermissions}
                  onOpenPicker={() => setPickerOpen(true)}
                  onOpenOrders={() => open('orders')}
                  onUsdcReady={() => void refreshBalance()}
                  onCheckout={() =>
                    void run(
                      () => checkout(originalSession, wallet!, licensing, projectId, password, activeOffers),
                      'Checking permissions and preparing the wallet request…',
                      true,
                    )
                  }
                  run={run}
                />
              )}
              {screen === 'preparing' && currentOrder && (
                <DeliveryProgress
                  order={currentOrder}
                  step={step}
                  busy={busy}
                  resume={() => void run(() => exportOrder(currentOrder), 'Checking saved order…', true)}
                />
              )}
              {screen === 'delivery' && files && (
                <>
                  <EditionPanel
                    master={files.master}
                    current={files.files}
                    key={files.master.txHash}
                    restore={() => { setHandoff(undefined); deliver({ ...files, files: files.master }) }}
                    sign={(bytes, format) => void run(async () => {
                      const cut = await files.master.signCut(bytes, format, wallet!)
                      setHandoff(undefined)
                      deliver({ ...files, files: { ...cut, signCut: files.master.signCut } })
                    }, 'Signing and verifying this edition…')}
                  />
                  <MixDownloads
                    key={files.files.saved.editionDigest}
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
          )) || (showPublishPage && (
            <PublishPage
              pubStage={pubStage}
              isPublished={panel === 'published'}
              publishedMessage={published}
              pubHeadingRef={pubHeadingRef}
              publishAlert={publishAlert}
              busy={busy}
              message={message}
              error={error || walletError}
              candidates={candidates}
              account={account}
              selected={selected}
              loadingCatalog={busy || (!syncPending && !project.ready)}
              local={local}
              required={required}
              walletAccount={wallet?.account}
              connect={connect}
              onStageChange={setPubStage}
              onBackToMix={() => { setPanel(undefined); location.replace('#studio') }}
              onPublishAnother={() => { confirm(''); setPubStage('audio'); setPanel('publish') }}
              onReload={refresh}
              onAddCandidate={addCandidate}
              onConnectWallet={() => setPickerOpen(true)}
              onSubmit={submit}
            />
          )),
          panelOpen: !!panel,
          offers: activeOffers,
          review: () => open('review'),
          share: (
            <button className={secondary} onClick={() => { share(undefined); open('share') }}>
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
                {source.listing && !source.listing.seeded && source.listing.grant.payee !== account && (
                  <button type="button" className={secondary} onClick={() => { open('review'); setRequestStem(source.listing!.id) }}>
                    Request permission
                  </button>
                )}
                {restricted.map(([bit, label]) => (
                  <button
                    key={bit}
                    className={secondary}
                    onClick={() => {
                      const next = resetEdit(session, i, bit)
                      update(next, next.clips.findIndex((c) => c.source === i))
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
                <button className={secondary} onClick={() => { replaceAt(i); open('browse'); void refresh() }}>
                  Find compatible
                </button>
              </div>
            )
          },
          actions: (
            <>
              {purchased && (
                <button className={secondary} disabled={busy} onClick={(event) => { trigger.current = event.currentTarget; void run(() => exportOrder(purchased), 'Checking saved order…', true) }}>
                  {workingDifference({ session, licensing }, purchased)} · Open purchase
                </button>
              )}
              {account && (
                <button className={secondary} disabled={busy} onClick={() => open('orders')}>
                  <IconFolder size={15} />
                  {pending ? 'Pending order' : 'Orders'} · {orders.length}
                </button>
              )}
              {account && (
                <button
                  className={secondary}
                  disabled={busy}
                  onClick={() => {
                    open('activity')
                    if (wallet) void refreshReviews(wallet)
                  }}
                >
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
            <button className={session.sources.length ? secondary : primary} onClick={() => { open('browse'); void refresh() }}>
              <IconLayers size={16} />
              Browse recordings
            </button>
          ),
          checkout:
            selected.length > 0 ? (
              <button data-tutorial="checkout" className={primary} onClick={() => open('review')}>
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
                    else if (publish || ordersOpen || procurement !== null) location.replace('#studio')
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
                          <Dialog.Close className="fc-btn fc-btn-ghost fc-btn-sm fc-btn-icon" disabled={busy} aria-label="Close">
                            <IconX size={17} />
                          </Dialog.Close>
                        </div>
                        <div inert={busy} aria-busy={busy} className="ar-panel">
                          {panel === 'activity' && (activity || connect)}
                          {panel === 'share' && (!wallet ? connect : (
                            <MixSharePanel
                              session={session}
                              projectName={projectName}
                              previewAllowed={previewAllowed}
                              setPreviewAllowed={permit}
                              link={link}
                              draft={draft}
                              activity={activity}
                              onCreateLink={() =>
                                void run(async () => {
                                  const wav = await (await fetch(draft)).blob()
                                  const recipeHex = hex(pack(session).recipe)
                                  const history = await list()
                                  const root = history.find(r => r.id === projectId)
                                  const version = history.find(r => r.parent === projectId && r.id === root?.sourceVersion)
                                  const identity = draftIdentity({ licensing, session })
                                  const sourceVersion = version && draftIdentity(version) === identity ? version.id : undefined
                                  const result = await createReviewLink(wallet, {
                                    projectTitle: projectName.trim() || 'Untitled mix',
                                    campaignLabel: brief?.label ?? campaign,
                                    previewAllowed,
                                    expiresInHours: 72,
                                    versions: [{
                                      sourceProject: projectId,
                                      ...(sourceVersion ? { sourceVersion } : {}),
                                      draftDigest: identity,
                                      versionNumber: 1,
                                      label: (projectName.trim() || 'Draft').slice(0, 80),
                                      notes: 'Studio listening draft',
                                      recipeHex,
                                      durationSeconds: duration(session) / 48000,
                                      wav,
                                    }],
                                  })
                                  share(result)
                                }, 'Authorizing review…')
                              }
                            />
                          ))}
                          {panel === 'browse' && (
                            <MixBrowsePanel
                              procurement={procurement}
                              manual={manual}
                              busy={busy}
                              complete={complete}
                              published={published}
                              target={target}
                              session={session}
                              requestedRows={requestedRows}
                              requestedRecording={requestedRecording}
                              candidates={candidates}
                              account={account}
                              selected={selected.filter((s) => s !== session.sources[target ?? -1]?.listing)}
                              loading={busy || !project.ready}
                              mixedAssets={mixedAssets}
                              total={total}
                              orderAssetSymbol={orderAssetSymbol}
                              inMix={inMix}
                              otherSources={otherSources}
                              browsing={browsing}
                              onReload={refresh}
                              onStart={browsing ? row => void run(async () => {
                                const source = await preview(row)
                                await newProject({
                                  sources: [source], tracks: [channel()],
                                  clips: [{ source: 0, track: 0, from: 0, to: source.frames, start: 0 }],
                                }, row.title)
                                setPanel(undefined)
                                location.replace('#studio')
                              }, 'Starting a new project…') : undefined}
                              onAdd={addCandidate}
                              onReviewLicense={() => { open('review'); if (manual?.privateOffer) setRequestStem(requestedRows[0]?.id) }}
                              onStartSeparateMix={() => void run(async () => {
                                const sources = []
                                for (const row of requestedRows) sources.push(await preview(row))
                                await newProject({
                                  sources, tracks: sources.map(() => channel()),
                                  clips: sources.map((source, i) => ({ source: i, track: i, from: 0, to: source.frames, start: 0 })),
                                }, requestedRows.map(r => r.title).join(' / ').slice(0, 70))
                              }, 'Starting a new project…')}
                              onOpenMix={() => { setPanel(undefined); location.replace('#studio') }}
                            />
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
