import { useCallback, useEffect, useRef, useState } from 'react'
import './verifier-tools.css'
import {
  Pagination, ReviewHistory, signDecision, subject, asHex, type Signed, AppShell, DeliveryStatus, productionPackage, IconAlert, IconClock, IconInfo, IconRefresh, SleevePrint, SoundField, Wave, fetchReview, formatAudioTime, openVerifier, postComment,
  purchaseFileName, reviewKit, reviewRequest, reviewStatus, submitDecision, testnetTxUrl, Unavailable, usePagination,
  type ClientSession, type ReviewDecision,
} from '@stemproof/ui'
import { Mark } from '@stemproof/ui/site'
import {
  decisionRefFromReceipt,
  FOCUS_REFRESH_COOLDOWN_MS,
  formatRefreshDateTime,
  formatRefreshTime,
  isAbortError,
  isOwnDecision,
  latestDecision,
  reconcileDecision,
  REVIEW_REFRESH_INTERVAL_MS,
  type DecisionNotice,
  type DecisionRef,
} from './clientReviewSync'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'

function download(file: File) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export default function ClientReview({ token }: { token: string }) {
  const [data, setData] = useState<ClientSession>()
  const [view, show] = useState('Listen')
  const [index, select] = useState(0)
  const [audio, setAudio] = useState<{ url: string; samples: Int16Array }>()
  const pending=useRef<Signed|undefined>(undefined)
  const player = useRef<HTMLAudioElement>(null)
  const [playing, play] = useState(false)
  const resume = useRef(false)
  const [time, seek] = useState(0)
  const [authorName, name] = useState('')
  const [unresolved,filterOpen]=useState(false)
  const [replyId,reply]=useState('')
  const [commentsByVersion, write] = useState<Record<string, string>>({})
  const [notesByVersion, setNote] = useState<Record<string, string>>({})
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [gone, unavailable] = useState(false)
  const [retry, reload] = useState(0)
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [notice, setNotice] = useState<DecisionNotice | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const dataRef = useRef<ClientSession | undefined>(undefined)
  const busyRef = useRef(false)
  const indexRef = useRef(0)
  const selectedVersionIdRef = useRef<string | undefined>(undefined)
  const inFlightRef = useRef<AbortController | null>(null)
  const latestSeqRef = useRef(0)
  const appliedSeqRef = useRef(0)
  const ownDecisionRef = useRef<DecisionRef | null>(null)
  const ownIdsRef = useRef<Set<string>>(new Set())
  const dismissedKeyRef = useRef<string | null>(null)
  const pendingRefetchRef = useRef(false)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastFocusRefreshRef = useRef(0)
  const isMountedRef = useRef(true)
  const version = data?.versions[index]
  selectedVersionIdRef.current = version?.id
  indexRef.current = index
  const body = version ? commentsByVersion[version.id] ?? '' : ''
  const note = version ? notesByVersion[version.id] ?? '' : ''
  const duration = version?.durationSeconds ?? 0
  const thread=data?.comments.filter(c=>c.versionId===version?.id)??[]
  const replying=thread.find(c=>c.id===replyId)
  const comments=thread.filter(c=>!unresolved||!c.resolved)
  const commentsPage = usePagination(comments, {
    defaultPageSize: 10,
    resetKey: `${version?.id ?? ''}|${unresolved}`,
  })
  const postedComment = useRef<string | null>(null)
  useEffect(() => {
    if (!postedComment.current) return
    // Wait for the new page count before navigating across a page boundary.
    const index = comments.findIndex(comment => comment.id === postedComment.current)
    postedComment.current = null
    if (index >= 0) commentsPage.setPage(Math.floor(index / commentsPage.pageSize) + 1)
  }, [comments, commentsPage.pageSize, commentsPage.setPage])
  const versionTag = (id: string | null | undefined) => {
    if (!id) return undefined
    const match = data?.versions.find(v => v.id === id)
    return match ? `V${match.versionNumber} · ${match.label}` : undefined
  }
  const mismatch = Boolean(
    data &&
    data.status === 'approved' &&
    data.deliverableAllowed &&
    data.deliveryVersionId &&
    data.decisionVersionId !== data.deliveryVersionId,
  )
  const approvalLabel = versionTag(data?.decisionVersionId) ?? 'another version'
  const deliveryLabel = versionTag(data?.deliveryVersionId) ?? 'an older licensed version'
  const warning = mismatch && <section className="cr-mismatch" role="alert" aria-label="Approval and delivery mismatch">
    <h2><IconAlert size={18}/>{view === 'Delivery' ? 'Approval mismatch. Downloads are locked.'
      : 'Approved version does not match the licensed download'}</h2>
    <div className="cr-pair">
      <p>You approved <strong>{approvalLabel}</strong></p>
      <p>The licensed delivery on this link is <strong>{deliveryLabel}</strong></p>
    </div>
    <p>Ask the producer for a new link with the approved version to unlock downloads.</p>
  </section>

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const invalidatePendingPolls = useCallback(() => {
    inFlightRef.current?.abort()
    inFlightRef.current = null
    latestSeqRef.current += 1
    appliedSeqRef.current = latestSeqRef.current
  }, [])

  const report = useCallback((e: unknown) => {
    if (e instanceof Unavailable) {
      clearPollTimer()
      inFlightRef.current?.abort()
      inFlightRef.current = null
      dataRef.current = undefined
      unavailable(true)
      setData(undefined)
      setLastRefreshedAt(null)
      setRefreshError('')
      setNotice(null)
    } else {
      fail(e instanceof Error ? e.message : 'Could not open this review. Please retry.')
    }
  }, [clearPollTimer])

  const commitSession = useCallback((next: ClientSession, seq: number, refreshedAt: number) => {
    if (!isMountedRef.current || seq < appliedSeqRef.current) return false
    appliedSeqRef.current = seq
    const previous = dataRef.current
    dataRef.current = next
    setData(next)
    setLastRefreshedAt(refreshedAt)
    setRefreshError('')
    const currentId = selectedVersionIdRef.current
    if (currentId) {
      const nextIndex = next.versions.findIndex(v => v.id === currentId)
      if (nextIndex >= 0 && nextIndex !== indexRef.current) {
        indexRef.current = nextIndex
        select(nextIndex)
      } else if (nextIndex < 0 && next.versions.length > 0) {
        indexRef.current = 0
        select(0)
      }
    }
    const nextNotice = reconcileDecision({
      previous,
      next,
      ownDecision: ownDecisionRef.current,
      ownIds: ownIdsRef.current,
      dismissedKey: dismissedKeyRef.current,
    })
    const nextLatest = latestDecision(next)
    if (nextNotice) {
      setNotice(nextNotice)
    } else if (!nextLatest || isOwnDecision(nextLatest, ownIdsRef.current) || dismissedKeyRef.current === nextLatest.key) {
      setNotice(null)
    }
    return true
  }, [])

  const refreshReview = useCallback(async (options?: { initial?: boolean; manual?: boolean; force?: boolean; reason?: 'poll' | 'visibility' | 'focus' | 'online' }) => {
    if (!isMountedRef.current) return false
    if (!options?.initial && !options?.force && busyRef.current) {
      if (options?.reason === 'visibility' || options?.reason === 'focus' || options?.reason === 'online' || options?.manual) {
        pendingRefetchRef.current = true
      }
      return false
    }
    if (inFlightRef.current && (options?.reason === 'poll' || options?.reason === 'focus')) {
      return false
    }
    inFlightRef.current?.abort()
    const controller = new AbortController()
    inFlightRef.current = controller
    const seq = ++latestSeqRef.current
    if (!options?.initial) setRefreshing(true)
    if (options?.manual) fail('')
    try {
      const latest = await fetchReview(token, { signal: controller.signal })
      if (controller.signal.aborted || !isMountedRef.current) return false
      commitSession(latest, seq, Date.now())
      if (options?.initial) fail('')
      return true
    } catch (e) {
      if (controller.signal.aborted || isAbortError(e) || !isMountedRef.current) return false
      if (e instanceof Unavailable || !dataRef.current) {
        report(e)
      } else {
        setRefreshError('Could not refresh review.')
      }
      return false
    } finally {
      if (inFlightRef.current === controller) inFlightRef.current = null
      if (isMountedRef.current && !options?.initial) setRefreshing(false)
    }
  }, [commitSession, report, token])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      clearPollTimer()
      inFlightRef.current?.abort()
      inFlightRef.current = null
    }
  }, [clearPollTimer])

  useEffect(() => {
    clearPollTimer()
    invalidatePendingPolls()
    dataRef.current = undefined
    ownDecisionRef.current = null
    ownIdsRef.current = new Set()
    dismissedKeyRef.current = null
    pendingRefetchRef.current = false
    unavailable(false)
    setData(undefined)
    setLastRefreshedAt(null)
    setRefreshError('')
    setNotice(null)
    setHistoryOpen(false)
    void refreshReview({ initial: true, force: true })
  }, [clearPollTimer, invalidatePendingPolls, refreshReview, retry])

  useEffect(() => {
    if (gone || !data) {
      clearPollTimer()
      return
    }
    let active = true
    const schedule = () => {
      clearPollTimer()
      if (!active || document.visibilityState !== 'visible') return
      pollTimerRef.current = setTimeout(() => {
        void runAndSchedule('poll')
      }, REVIEW_REFRESH_INTERVAL_MS)
    }
    const runAndSchedule = async (reason: 'poll' | 'visibility' | 'focus' | 'online') => {
      if (!active || document.visibilityState !== 'visible') return
      clearPollTimer()
      await refreshReview({ reason })
      if (!active) return
      schedule()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        lastFocusRefreshRef.current = Date.now()
        void runAndSchedule('visibility')
      } else {
        clearPollTimer()
      }
    }
    const onFocus = () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - lastFocusRefreshRef.current < FOCUS_REFRESH_COOLDOWN_MS) return
      lastFocusRefreshRef.current = now
      void runAndSchedule('focus')
    }
    const onOnline = () => {
      if (document.visibilityState === 'visible') void runAndSchedule('online')
    }
    schedule()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
    return () => {
      active = false
      clearPollTimer()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
    }
  }, [clearPollTimer, gone, Boolean(data), refreshReview])

  const expiresAt = data?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const timer = setTimeout(() => report(new Unavailable()), Math.max(0, Date.parse(expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [expiresAt, report])
  useEffect(() => {
    if (!version) return
    let current = true
    let url: string
    setAudio(undefined)
    void reviewRequest(token, '/versions/' + version.id + '/audio').then(r => r.arrayBuffer()).then(async bytes => {
      const digest=asHex(await crypto.subtle.digest('SHA-256',bytes))
      if(digest!==version.previewHash)throw Error('Preview checksum mismatch. Reload before signing.')
      if (!current) return
      url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
      setAudio({ url, samples: new Int16Array(bytes, 44) })
    }).catch(e => { if (current) report(e) })
    return () => { current = false; if (url) URL.revokeObjectURL(url) }
  }, [token, version?.id, retry])

  async function run(action: () => Promise<void>) {
    busyRef.current = true
    wait(true)
    fail('')
    try { await action() } catch (e) { report(e) } finally {
      busyRef.current = false
      wait(false)
      if (pendingRefetchRef.current && document.visibilityState === 'visible' && isMountedRef.current) {
        pendingRefetchRef.current = false
        void refreshReview({ reason: 'visibility' })
      }
    }
  }
  function jump(t: number) {
    if (player.current) player.current.currentTime = t
    seek(t)
  }
  async function decide(decision: ReviewDecision['decision']) {
    if (!version || !data || !audio) return
    const prior=pending.current?.event
    if(!prior||prior.versionId!==version.id||prior.decision!==decision||prior.authorName!==authorName.trim()||prior.note!==note.trim()){
      try{
        pending.current=await signDecision({...subject(data,version),decision,authorName:authorName.trim(),note:note.trim()})
      }catch{throw Error('Could not sign. Retry in a current browser over HTTPS. Your note is still here.')}
    }
    inFlightRef.current?.abort()
    inFlightRef.current = null
    const submittedRequestId = pending.current!.event.requestId
    ownIdsRef.current.add(submittedRequestId)
    const saved=await submitDecision(token,pending.current!)
    if(saved.event.requestId!==submittedRequestId)throw Error('Could not confirm this decision. Retry.')
    const ownRef = decisionRefFromReceipt(saved)
    ownDecisionRef.current = ownRef
    ownIdsRef.current.add(ownRef.key)
    ownIdsRef.current.add(submittedRequestId)
    dismissedKeyRef.current = null
    setNotice(null)
    pending.current=undefined
    setNote(prev => ({ ...prev, [version.id]: '' }))
    const seq = ++latestSeqRef.current
    const latest = await fetchReview(token)
    commitSession(latest, seq, Date.now())
  }
  async function deliver(action: 'verify' | 'listening' | 'wav' | 'brief' | 'kit' | 'backup' | 'package') {
    // Recheck access even for locally assembled setup files.
    inFlightRef.current?.abort()
    inFlightRef.current = null
    const seq = ++latestSeqRef.current
    const latest = await fetchReview(token)
    commitSession(latest, seq, Date.now())
    if (!latest.deliverableAllowed || !latest.reviewKitJson || !latest.briefJson) throw new Unavailable()
    if (latest.status === 'approved' && latest.deliveryVersionId &&
        latest.decisionVersionId !== latest.deliveryVersionId) {
      throw Error('The approved version does not match this licensed delivery. Ask the producer for a new review link.')
    }
    const hash = latest.txHash ?? data?.txHash ?? ''
    const kit = JSON.parse(latest.reviewKitJson)
    const brief = new File([latest.briefJson], purchaseFileName(hash, 'brief'), { type: 'application/json' })
    if (action === 'brief') return download(brief)
    const enc = new TextEncoder()
    if (action === 'kit') {
      return download(new File([reviewKit(enc.encode(kit.policy), enc.encode(kit.validators))],
        purchaseFileName(hash, 'review-kit')))
    }
    if (action === 'listening' && !latest.multitrack) {
      const audio = await reviewRequest(token, '/listening')
      return download(new File([await audio.blob()], purchaseFileName(hash, 'listening'), { type: 'audio/wav' }))
    }
    const filename=latest.multitrack?
      latest.campaignLabel.replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,75)+'-'+hash.slice(0,12)+'-master.wav':
      purchaseFileName(hash,'private')
    const backup=latest.multitrack && (action==='verify'||action==='backup'||action==='package')?
      new File([await (await reviewRequest(token,'/evidence')).blob()],filename.replace(/\.wav$/,'.stpf')):undefined
    if(action==='backup' && backup)return download(backup)
    const response = await reviewRequest(token, '/deliverable')
    const wav = new File([await response.blob()], filename, { type: 'audio/wav' })
    if (action === 'wav' || action === 'listening') return download(wav)
    if(action==='package' && backup){
      return download(productionPackage(filename.replace(/-master\.wav$/,''),new Uint8Array(await wav.arrayBuffer()),new Uint8Array(await backup.arrayBuffer())))
    }
    openVerifier({
      origin: 'review',
      wav,...(backup?{backup}:{}),
      brief,
      policy: new File([kit.policy], purchaseFileName(hash, 'brief').replace(/-brief\.json$/, '-policy.json'), { type: 'application/json' }),
      validators: new File([kit.validators], purchaseFileName(hash, 'brief').replace(/-brief\.json$/, '-validators.toml'), { type: 'text/plain' }),
    })
  }
  const disabled = busy || !authorName.trim()
  const noticeBanner = notice && (() => {
    const newAuthor = notice.current.authorName || 'Another reviewer'
    const newVersion = versionTag(notice.current.versionId) ?? 'a version'
    const newStatus = reviewStatus[notice.current.status]
    const decidedMs = notice.current.decidedAt ? Date.parse(notice.current.decidedAt) : Number.NaN
    const atTime = Number.isFinite(decidedMs) ? ' at ' + formatRefreshTime(decidedMs) : ''
    const prevSummary = notice.previous
      ? `${reviewStatus[notice.previous.status]} on ${versionTag(notice.previous.versionId) ?? 'a version'}`
      : ''
    const isSuperseded = notice.kind === 'superseded'
    return <section
      className="cr-notice"
      data-kind={notice.kind}
      role={isSuperseded ? 'alert' : 'status'}
      aria-label={isSuperseded ? 'Decision superseded' : 'Decision updated'}
    >
      <div className="cr-notice-title">
        {isSuperseded ? <IconAlert size={16} /> : <IconInfo size={16} />}
        <span>{isSuperseded ? 'Your decision was superseded' : 'Decision updated'}</span>
      </div>
      <p>
        {isSuperseded
          ? `${newAuthor} submitted ${newStatus} for ${newVersion}${atTime}${prevSummary ? `, replacing your ${prevSummary}` : ''}.`
          : `${newAuthor} submitted ${newStatus} for ${newVersion}${atTime}.${prevSummary ? ` Previous decision: ${prevSummary}.` : ''}`}
      </p>
      {notice.current.note && <p className="cr-notice-note">Note: {notice.current.note}</p>}
      <div className="cr-notice-actions">
        {!!data?.decisions?.length && <button type="button" className={secondary} onClick={() => { show('Listen'); setHistoryOpen(true) }}>View decision history</button>}
        <button type="button" className={secondary} onClick={() => { dismissedKeyRef.current = notice.key; setNotice(null) }}>Dismiss</button>
      </div>
    </section>
  })()
  return <AppShell className="viewer" groups={[]} hideHelp tutorialScope="review" headerLeft={
    <div className="offline-brand-bar">
      <span className="fc-brand-link"><Mark /><span className="fc-brand-name">StemProof</span></span>
      <span className="offline-brand-sep" /><span className="fc-topbar-title">Client review</span>
    </div>
  }>
    <main className="fc-frame cr">
      {gone ? <section className="cr-unavailable">
        <SoundField scene="review" />
        <div className="cr-unavailable-body">
          <span className="cr-unavailable-icon" aria-hidden="true"><IconAlert size={20} /></span>
          <h1 className="fc-page-title">Review unavailable</h1>
          <p>Ask the producer for a new link. This one is invalid, expired or revoked.</p>
          <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#home">Return to StemProof</a>
        </div>
      </section> : <>
        {error && <div className="fc-band cr-row" role="alert">{error}
          <button className={secondary} onClick={() => { fail(''); reload(retry + 1) }}>Reload review</button>
        </div>}
        {!data && !error && <p className="fc-band" role="status">Opening review…</p>}
        {data && version && <>
          <header className="fc-band cr-heading">
            <div className="cr-press" aria-hidden="true">
              <span className="record-disc"><Mark /></span>
              <SleevePrint id={data.orderDigest ?? data.projectTitle} />
            </div>
            <div className="cr-heading-copy">
              <h1 className="fc-page-title">{data.projectTitle}</h1>
              <p className="sp-field-hint">{data.campaignLabel !== data.projectTitle && data.campaignLabel ? data.campaignLabel + ' · ' : ''}
                Link expires {new Date(data.expiresAt).toLocaleString()}</p>
              <div className="cr-sync-row">
                <span
                  className="cr-sync-status"
                  data-stale={Boolean(refreshError)}
                  title={lastRefreshedAt ? 'Last successful refresh: ' + formatRefreshDateTime(lastRefreshedAt) : undefined}
                >
                  <IconClock size={13} />
                  <span className="numeric">
                    {lastRefreshedAt
                      ? 'Updated ' + formatRefreshTime(lastRefreshedAt)
                      : 'Refreshing…'}
                  </span>
                </span>
                <button
                  type="button"
                  className={secondary + ' cr-refresh-btn'}
                  data-refreshing={refreshing}
                  aria-busy={refreshing}
                  disabled={busy || refreshing}
                  onClick={() => void refreshReview({ manual: true })}
                >
                  <IconRefresh size={13} />
                  Refresh
                </button>
              </div>
            </div>
          </header>
          <div className="fc-console cr-console">
            <section className="fc-band cr-deck">
              <div className="fc-segmented" role="group" aria-label="Mix versions">
                {data.versions.map((v, i) => <button key={v.id} disabled={busy} aria-pressed={index === i}
                  onClick={() => {
                    if (i === index) return
                    resume.current = playing
                    player.current?.pause()
                    play(false)
                    setAudio(undefined)
                    seek(time >= v.durationSeconds ? 0 : time)
                    pending.current=undefined
                    selectedVersionIdRef.current = v.id
                    indexRef.current = i
                    select(i)
                  }}>V{v.versionNumber} · {v.label}</button>)}
              </div>
              {version.notes && <p>{version.notes}</p>}
              <div className="transport">
                {audio && <audio ref={player} src={audio.url}
                  onLoadedMetadata={e => {
                    e.currentTarget.currentTime = time
                    if (resume.current) void e.currentTarget.play().catch(report)
                    resume.current = false
                  }}
                  onTimeUpdate={e => seek(e.currentTarget.currentTime)}
                  onPlay={() => play(true)} onPause={() => play(false)} onEnded={() => jump(0)} />}
                <button className={'play' + (playing ? ' playing' : '')} aria-label={playing ? 'Pause' : 'Play'}
                  disabled={!audio} onClick={() => playing ? player.current?.pause() : void player.current?.play().catch(report)} />
                <div className="now"><span className="now-label">{audio ? (data.multitrack?'Master':'Preview') : 'Loading…'}</span>
                  <time className="numeric">{formatAudioTime(time)}</time></div>
                <div className="timeline">
                  {audio && <Wave pcm={audio.samples} count={240} played={duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0} />}
                  <i style={{ left: (duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0) + '%' }} />
                  <input aria-label="Playback position" type="range" min={0} max={duration > 0 ? duration : 0} step={0.01} value={duration > 0 ? Math.min(duration, Math.max(0, time)) : 0}
                    disabled={!audio} onChange={e => jump(+e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                        e.preventDefault()
                        jump(Math.min(duration, Math.max(0, time + (e.key === 'ArrowRight' ? 1 : -1))))
                      }
                    }} />
                  {comments.map((c, i) => <button key={c.id} className="cr-marker" title={c.body}
                    aria-label={'Jump to ' + formatAudioTime(c.timestampMs / 1000) + ' by ' + c.authorName}
                    style={{ left: (duration > 0 ? Math.min(100, Math.max(0, c.timestampMs / (duration * 10))) : 0) + '%' }} onClick={() => {
                      commentsPage.setPage(Math.floor(i / commentsPage.pageSize) + 1)
                      jump(c.timestampMs / 1000)
                    }} />)}
                </div>
                <time className="duration numeric">{formatAudioTime(duration)}</time>
              </div>
              <div className="cr-review-bar">
                <p role="status" className="cr-verdict" data-decision={data.status}>{[reviewStatus[data.status], versionTag(data.decisionVersionId), data.decisionAuthor].filter(Boolean).join(' · ')}</p>
                <div className="fc-segmented" role="group" aria-label="Review view">
                  {(data.deliverableAllowed && data.txHash ? ['Listen','Comments','Delivery'] : ['Listen','Comments']).map(tab =>
                    <button key={tab} aria-pressed={view === tab} onClick={() => show(tab)}>
                      {tab}{tab === 'Comments' && ' (' + comments.length + ')'}
                    </button>
                  )}
                </div>
              </div>
            </section>
            {refreshError && <div className="cr-refresh-alert" role="status" aria-label="Refresh status">
              <div className="cr-refresh-alert-body">
                <IconAlert size={16} />
                <span>
                  {refreshError}
                  {lastRefreshedAt ? ` Showing last update from ${formatRefreshTime(lastRefreshedAt)}.` : ''}
                </span>
              </div>
              <button type="button" className={secondary} disabled={busy || refreshing} onClick={() => void refreshReview({ manual: true })}>Retry</button>
            </div>}
            {noticeBanner}
            <DeliveryStatus review={data} />
            {view !== 'Delivery' && warning}
            <div className="cr-columns" hidden={view === 'Delivery'}>
              <section className="fc-band">
                <h2>Feedback</h2>
                <label>Your name<input className="sp-input" disabled={busy} required value={authorName} maxLength={80} autoComplete="name" onChange={e => name(e.target.value)} /></label>
                {replying && <p>Replying to {replying.authorName} · {replying.body} <button className={secondary} onClick={()=>reply('')}>Cancel reply</button></p>}
                <label>Comment<input className="sp-input" disabled={busy} onFocus={() => player.current?.pause()} value={body} maxLength={1500} onChange={e => write({ ...commentsByVersion, [version.id]: e.target.value })} /></label>
                <button className={secondary} disabled={disabled || !body.trim() || !audio} onClick={() => run(async () => {
                  const created = await postComment(token, { versionId: version.id, authorName, timestampMs: Math.round(time * 1000), body, ...(replying?{replyTo:replying.id}:{}) })
                  postedComment.current = created.id
                  reply('')
                  invalidatePendingPolls()
                  setData(prev => {
                    if (!prev) return prev
                    const updated = { ...prev, comments: [...prev.comments, created], commentCount: prev.comments.length + 1 }
                    dataRef.current = updated
                    return updated
                  })
                  write(prev => ({ ...prev, [version.id]: '' }))
                  show('Comments')
                })}>Post at {formatAudioTime(time)}</button>
              </section>
              <section className="fc-band" hidden={view !== 'Comments'}>
                <h2>Comments · {version.label}</h2>
                {!!thread.length && <label><input type="checkbox" checked={unresolved} onChange={()=>filterOpen(!unresolved)}/> Unresolved only</label>}
                {!comments.length && <p>{thread.length?'All comments resolved.':'No comments yet.'}</p>}
                {commentsPage.items.map(c => <div className="cr-comment" key={c.id}>
                  <button onClick={() => jump(c.timestampMs / 1000)}>{formatAudioTime(c.timestampMs / 1000)}</button>
                  <div>
                    <strong>{c.authorName}</strong>
                    {c.replyTo && <p className="sp-field-hint">Reply to {thread.find(p=>p.id===c.replyTo)?.body}</p>}
                    <p>{c.body}</p>
                    <div className="flex flex-wrap gap-2">
                      <button className={secondary} disabled={busy} onClick={()=>{jump(c.timestampMs/1000);reply(c.id);show('Listen')}}>Reply</button>
                      <button className={secondary} disabled={busy} onClick={()=>run(async()=>{
                        const nextResolved = !c.resolved
                        await reviewRequest(token,'/comments/'+c.id+'/state',{resolved:nextResolved})
                        invalidatePendingPolls()
                        setData(prev => {
                          if (!prev) return prev
                          const updated = { ...prev, comments: prev.comments.map(row => row.id === c.id ? { ...row, resolved: nextResolved } : row) }
                          dataRef.current = updated
                          return updated
                        })
                      })}>{c.resolved?'Reopen':'Resolve'}</button>
                    </div>
                  </div>
                </div>)}
                <Pagination
                  compact
                  page={commentsPage.page}
                  pageSize={commentsPage.pageSize}
                  totalItems={commentsPage.totalItems}
                  onPageChange={commentsPage.setPage}
                  pageSizeOptions={[10, 25, 50]}
                  onPageSizeChange={commentsPage.setPageSize}
                  label="Comments pagination"
                  itemLabel={['comment', 'comments']}
                />
              </section>
              <section className="fc-band" hidden={view !== 'Listen'}>
                <h2>Decision · {version.label}</h2>
                {data.decisionNote && <p>{data.decisionNote}</p>}
                <p className="sp-field-hint">Save the signed JSON for verification. {data.previewAllowed?'The current approval also permits saving the reviewed WAV.':'Receipt only. Ask the producer for the exact reviewed WAV.'}</p>
                {!!data.decisions?.length && <details open={historyOpen} onToggle={e => setHistoryOpen(e.currentTarget.open)}><summary>Decision history · {data.decisions.length}</summary>
                  <ReviewHistory review={data} token={token} jump={(id,t)=>{show("Listen");if(id!==version.id){pending.current=undefined;setAudio(undefined);const nextIndex=data.versions.findIndex(x=>x.id===id);selectedVersionIdRef.current=id;indexRef.current=nextIndex;select(nextIndex);seek(t)}else jump(t)}}/>
                </details>}
                {!mismatch && data.deliverableAllowed && data.deliveryVersionId && data.deliveryVersionId !== version.id &&
                  <p className="sp-alert sp-alert-warn">Approving {versionTag(version.id)} will lock downloads.
                    {' '}This link only licenses {versionTag(data.deliveryVersionId)}.</p>}
                <label>Decision note (optional)<input className="sp-input" disabled={busy} value={note} maxLength={1500} onChange={e => setNote({ ...notesByVersion, [version.id]: e.target.value })} /></label>
                <div className="cr-row">
                  <button className={primary} disabled={disabled||!audio} onClick={() => run(() => decide('approved'))}>Approve</button>
                  <button className={secondary} disabled={disabled||!audio} onClick={() => run(() => decide('changes_requested'))}>Request changes</button>
                </div>
                <p className="sp-field-hint">{!authorName.trim() ? 'Enter your name to comment or decide.' : 'The latest decision applies. Names are self-reported.'}</p>
              </section>
            </div>
            {data.deliverableAllowed && data.txHash && <section hidden={view !== 'Delivery'} className="fc-band cr-delivery">
              {!mismatch && <h2>{data.multitrack?'Licensed delivery':'Licensed delivery · '+deliveryLabel}</h2>}
              {mismatch ? view === 'Delivery' && warning : <p>Checked against the brief and trust files supplied with this review link and the <a href={testnetTxUrl(data.txHash)} target="_blank" rel="noreferrer">Stellar Testnet payment</a>.
                {' '}These inputs come from the producer. Confirm the brief and trust files independently before use.</p>}
              <div className="cr-row">
                <button disabled={busy || mismatch} className={primary} onClick={() => run(() => deliver('listening'))}>Download listening WAV</button>
                <p>Audio only. Use for playback and authorized distribution.</p>
              </div>
              <div className="cr-pair">
                <SleevePrint id={data.orderDigest ?? data.txHash}/>
                <div>
                  <strong>Named recipient only</strong>
                  <p id="private-delivery">{data.multitrack
                    ? 'The private delivery ZIP and private evidence backup contain original recordings and agreements. The ZIP includes the listening WAV and backup. Open both in the verifier.'
                    : 'The private licensed WAV contains original recordings, agreements and verification evidence. Keep it private.'}</p>
                  <div className="cr-row">
                    {data.multitrack ? <>
                      <button aria-describedby="private-delivery" disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('package'))}>Download private delivery ZIP</button>
                      <button aria-describedby="private-delivery" disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('backup'))}>Download private evidence backup</button>
                    </> : <button aria-describedby="private-delivery" disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('wav'))}>Download private licensed WAV</button>}
                  </div>
                </div>
              </div>
              <div className="cr-row cr-separate">
                {data.multitrack && <button className={secondary} disabled={busy || mismatch} onClick={() => run(() => deliver('verify'))}>Verify this edition</button>}
                <button disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('brief'))}>Download brief</button>
                <button disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('kit'))}>Download review kit</button>
              </div>
              {!mismatch && <div className="cr-row">
                <a className={secondary} href="./downloads/verifier.html" download>Offline verifier</a>
                {!data.multitrack && <button className="cr-verify" disabled={busy} onClick={() => run(() => deliver('verify'))}>Verify deliverable in offline verifier</button>}
              </div>}
            </section>}
            {busy && <p role="status" className="fc-band">Updating review…</p>}
          </div>
        </>}
      </>}
    </main>
  </AppShell>
}
