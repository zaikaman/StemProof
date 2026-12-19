import { useEffect, useRef, useState } from 'react'
import {
  AppShell, SleevePrint, Wave, fetchReview, formatAudioTime, openVerifier, postComment,
  purchaseFileName, reviewKit, reviewRequest, reviewStatus, submitDecision, testnetTxUrl, Unavailable,
  type ClientSession, type ReviewDecision,
} from '@stemproof/ui'
import { Mark } from '@stemproof/ui/site'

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
  const player = useRef<HTMLAudioElement>(null)
  const [playing, play] = useState(false)
  const resume = useRef(false)
  const [time, seek] = useState(0)
  const [authorName, name] = useState('')
  const [commentsByVersion, write] = useState<Record<string, string>>({})
  const [notesByVersion, setNote] = useState<Record<string, string>>({})
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [gone, unavailable] = useState(false)
  const [retry, reload] = useState(0)
  const version = data?.versions[index]
  const body = version ? commentsByVersion[version.id] ?? '' : ''
  const note = version ? notesByVersion[version.id] ?? '' : ''
  const duration = version?.durationSeconds ?? 0
  const comments = data?.comments.filter(c => c.versionId === version?.id) ?? []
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

  function report(e: unknown) {
    if (e instanceof Unavailable) { unavailable(true); setData(undefined) }
    else fail(e instanceof Error ? e.message : 'Could not open this review. Please retry.')
  }
  useEffect(() => {
    let current = true
    void fetchReview(token).then(r => { if (current) setData(r) }).catch(e => { if (current) report(e) })
    return () => { current = false }
  }, [token, retry])
  useEffect(() => {
    if (!data) return
    const timer = setTimeout(() => report(new Unavailable()), Math.max(0, Date.parse(data.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [data])
  useEffect(() => {
    if (!version) return
    let current = true
    let url: string
    setAudio(undefined)
    void reviewRequest(token, '/versions/' + version.id + '/audio').then(r => r.arrayBuffer()).then(bytes => {
      if (!current) return
      url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
      setAudio({ url, samples: new Int16Array(bytes, 44) })
    }).catch(e => { if (current) report(e) })
    return () => { current = false; if (url) URL.revokeObjectURL(url) }
  }, [token, version?.id, retry])

  async function run(action: () => Promise<void>) {
    wait(true)
    fail('')
    try { await action() } catch (e) { report(e) } finally { wait(false) }
  }
  function jump(t: number) {
    if (player.current) player.current.currentTime = t
    seek(t)
  }
  async function decide(decision: ReviewDecision['decision']) {
    if (!version || !data) return
    const result = await submitDecision(token, { decision, versionId: version.id, authorName, note })
    setData({ ...data, ...result, decisionVersionId: version.id, decisionAuthor: authorName, decisionNote: note })
    setNote(prev => ({ ...prev, [version.id]: '' }))
  }
  async function deliver(action: 'verify' | 'wav' | 'brief' | 'kit') {
    // Recheck access even for locally assembled setup files.
    const latest = await fetchReview(token)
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
    const response = await reviewRequest(token, '/deliverable')
    const wav = new File([await response.blob()], purchaseFileName(hash, 'private'), { type: 'audio/wav' })
    if (action === 'wav') return download(wav)
    openVerifier({
      wav,
      brief,
      policy: new File([kit.policy], purchaseFileName(hash, 'brief').replace(/-brief\.json$/, '-policy.json'), { type: 'application/json' }),
      validators: new File([kit.validators], purchaseFileName(hash, 'brief').replace(/-brief\.json$/, '-validators.toml'), { type: 'text/plain' }),
    })
  }
  const disabled = busy || !authorName.trim()
  return <AppShell className="viewer" groups={[]} hideHelp headerLeft={
    <div className="offline-brand-bar">
      <span className="fc-brand-link"><Mark /><span className="fc-brand-name">StemProof</span></span>
      <span className="offline-brand-sep" /><span className="fc-topbar-title">Client review</span>
    </div>
  }>
    <main className="fc-frame cr">
      {gone ? <section className="fc-band">
        <h1 className="fc-page-title">Review unavailable</h1>
        <p>Ask the producer for a new link. This one is invalid, expired or revoked.</p>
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
            <div><h1 className="fc-page-title">{data.projectTitle}</h1>
              <p className="sp-field-hint">{data.campaignLabel !== data.projectTitle && data.campaignLabel ? data.campaignLabel + ' · ' : ''}
                Link expires {new Date(data.expiresAt).toLocaleString()}</p>
            </div>
          </header>
          {mismatch && <section className="fc-band cr-mismatch" role="alert" aria-label="Approval and delivery mismatch">
            <h2>Approved version does not match the licensed download</h2>
            <p>You approved {approvalLabel}. The licensed delivery on this link is {deliveryLabel}.
              {' '}Downloads are locked to prevent delivering the wrong recording. Ask the producer for a new review link
              with the licensed {approvalLabel} delivery.</p>
          </section>}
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
                <div className="now"><span className="now-label">{audio ? 'Preview' : 'Loading…'}</span>
                  <time className="numeric">{formatAudioTime(time)}</time></div>
                <div className="timeline">
                  {audio && <Wave pcm={audio.samples} count={240} played={time / duration} />}
                  <i style={{ left: time / duration * 100 + '%' }} />
                  <input aria-label="Playback position" type="range" min={0} max={duration} step={0.01} value={time}
                    disabled={!audio} onChange={e => jump(+e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                        e.preventDefault()
                        jump(Math.min(duration, Math.max(0, time + (e.key === 'ArrowRight' ? 1 : -1))))
                      }
                    }} />
                  {comments.map(c => <button key={c.id} className="cr-marker" title={c.body}
                    aria-label={'Jump to ' + formatAudioTime(c.timestampMs / 1000) + ' by ' + c.authorName}
                    style={{ left: c.timestampMs / (duration * 10) + '%' }} onClick={() => jump(c.timestampMs / 1000)} />)}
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
            <div className="cr-columns" hidden={view === 'Delivery'}>
              <section className="fc-band">
                <h2>Feedback</h2>
                <label>Your name<input className="sp-input" disabled={busy} required value={authorName} maxLength={80} autoComplete="name" onChange={e => name(e.target.value)} /></label>
                <label>Comment<input className="sp-input" disabled={busy} onFocus={() => player.current?.pause()} value={body} maxLength={1500} onChange={e => write({ ...commentsByVersion, [version.id]: e.target.value })} /></label>
                <button className={secondary} disabled={disabled || !body.trim() || !audio} onClick={() => run(async () => {
                  const created = await postComment(token, { versionId: version.id, authorName, timestampMs: Math.round(time * 1000), body })
                  setData({ ...data, comments: [...data.comments, created] })
                  write(prev => ({ ...prev, [version.id]: '' }))
                  show('Comments')
                })}>Post at {formatAudioTime(time)}</button>
              </section>
              <section className="fc-band" hidden={view !== 'Comments'}>
                <h2>Comments · {version.label}</h2>
                {!comments.length && <p>No comments yet.</p>}
                {comments.map(c => <div className="cr-comment" key={c.id}>
                  <button onClick={() => jump(c.timestampMs / 1000)}>{formatAudioTime(c.timestampMs / 1000)}</button>
                  <div><strong>{c.authorName}</strong><p>{c.body}</p></div>
                </div>)}
              </section>
              <section className="fc-band" hidden={view !== 'Listen'}>
                <h2>Decision · {version.label}</h2>
                {data.decisionNote && <p>{data.decisionNote}</p>}
                {data.deliverableAllowed && data.deliveryVersionId && data.deliveryVersionId !== version.id &&
                  <p className="sp-alert sp-alert-warn">This link’s licensed download is {versionTag(data.deliveryVersionId)},
                    {' '}not {versionTag(version.id)}. Approving {versionTag(version.id)} will lock downloads until the
                    producer sends a link with the matching license.</p>}
                <label>Decision note (optional)<input className="sp-input" disabled={busy} value={note} maxLength={1500} onChange={e => setNote({ ...notesByVersion, [version.id]: e.target.value })} /></label>
                <div className="cr-row">
                  <button className={primary} disabled={disabled} onClick={() => run(() => decide('approved'))}>Approve</button>
                  <button className={secondary} disabled={disabled} onClick={() => run(() => decide('changes_requested'))}>Request changes</button>
                </div>
                <p className="sp-field-hint">{!authorName.trim() ? 'Enter your name to comment or decide.' : 'A new decision replaces the previous one.'}</p>
              </section>
            </div>
            {data.deliverableAllowed && data.txHash && <section hidden={view !== 'Delivery'} className="fc-band cr-delivery">
              <h2>Licensed delivery · {versionTag(data.deliveryVersionId) ?? deliveryLabel}</h2>
              {mismatch ? <div className="sp-alert sp-alert-fail">
                <strong>Approval mismatch. Downloads are locked.</strong>
                <p>You approved {approvalLabel}, but this download is {deliveryLabel}. Delivering it would send the wrong
                  licensed recording. Ask the producer for a new review link with the licensed {approvalLabel} delivery.</p>
              </div> : <p>Checked against the brief and trust files supplied with this review link and the <a href={testnetTxUrl(data.txHash)} target="_blank" rel="noreferrer">Stellar Testnet payment</a>.
                {' '}These inputs come from the producer. Confirm the brief and trust files independently before use.</p>}
              <div className="cr-row">
                <button disabled={busy || mismatch} className={primary} onClick={() => run(() => deliver('wav'))}>Download WAV</button>
                <button disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('brief'))}>Download brief</button>
                <button disabled={busy || mismatch} className={secondary} onClick={() => run(() => deliver('kit'))}>Download review kit</button>
              </div>
              <div className="cr-row">
                {mismatch ? <span className={secondary} aria-disabled="true">Offline verifier</span>
                  : <a className={secondary} href="./downloads/verifier.html" download>Offline verifier</a>}
              </div>
              <button className="cr-verify" disabled={busy || mismatch} onClick={() => run(() => deliver('verify'))}>Verify deliverable in offline verifier</button>
            </section>}
            {busy && <p role="status" className="fc-band">Updating review…</p>}
          </div>
        </>}
      </>}
    </main>
  </AppShell>
}
