import { useEffect, useRef, useState } from 'react'
import './verifier-tools.css'
import {
  ReviewHistory, signDecision, subject, asHex, type Signed, AppShell, DeliveryStatus, productionPackage, IconAlert, SleevePrint, SoundField, Wave, fetchReview, formatAudioTime, openVerifier, postComment,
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
  const version = data?.versions[index]
  const body = version ? commentsByVersion[version.id] ?? '' : ''
  const note = version ? notesByVersion[version.id] ?? '' : ''
  const duration = version?.durationSeconds ?? 0
  const thread=data?.comments.filter(c=>c.versionId===version?.id)??[]
  const replying=thread.find(c=>c.id===replyId)
  const comments=thread.filter(c=>!unresolved||!c.resolved)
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
    wait(true)
    fail('')
    try { await action() } catch (e) { report(e) } finally { wait(false) }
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
    const saved=await submitDecision(token,pending.current!)
    if(saved.event.requestId!==pending.current!.event.requestId)throw Error('Could not confirm this decision. Retry.')
    setData(await fetchReview(token))
    pending.current=undefined
    setNote(prev => ({ ...prev, [version.id]: '' }))
  }
  async function deliver(action: 'verify' | 'listening' | 'wav' | 'brief' | 'kit' | 'backup' | 'package') {
    // Recheck access even for locally assembled setup files.
    const latest = await fetchReview(token)
    setData(latest)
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
  return <AppShell className="viewer" groups={[]} hideHelp headerLeft={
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
            <div><h1 className="fc-page-title">{data.projectTitle}</h1>
              <p className="sp-field-hint">{data.campaignLabel !== data.projectTitle && data.campaignLabel ? data.campaignLabel + ' · ' : ''}
                Link expires {new Date(data.expiresAt).toLocaleString()}</p>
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
                  reply('')
                  setData({ ...data, comments: [...data.comments, created] })
                  write(prev => ({ ...prev, [version.id]: '' }))
                  show('Comments')
                })}>Post at {formatAudioTime(time)}</button>
              </section>
              <section className="fc-band" hidden={view !== 'Comments'}>
                <h2>Comments · {version.label}</h2>
                {!!thread.length && <label><input type="checkbox" checked={unresolved} onChange={()=>filterOpen(!unresolved)}/> Unresolved only</label>}
                {!comments.length && <p>{thread.length?'All comments resolved.':'No comments yet.'}</p>}
                {comments.map(c => <div className="cr-comment" key={c.id}>
                  <button onClick={() => jump(c.timestampMs / 1000)}>{formatAudioTime(c.timestampMs / 1000)}</button>
                  <div>
                    <strong>{c.authorName}</strong>
                    {c.replyTo && <p className="sp-field-hint">Reply to {thread.find(p=>p.id===c.replyTo)?.body}</p>}
                    <p>{c.body}</p>
                    <div className="flex flex-wrap gap-2">
                      <button className={secondary} disabled={busy} onClick={()=>{jump(c.timestampMs/1000);reply(c.id);show('Listen')}}>Reply</button>
                      <button className={secondary} disabled={busy} onClick={()=>run(async()=>{
                        await reviewRequest(token,'/comments/'+c.id+'/state',{resolved:!c.resolved})
                        setData({...data,comments:data.comments.map(row=>row.id===c.id?{...row,resolved:!row.resolved}:row)})
                      })}>{c.resolved?'Reopen':'Resolve'}</button>
                    </div>
                  </div>
                </div>)}
              </section>
              <section className="fc-band" hidden={view !== 'Listen'}>
                <h2>Decision · {version.label}</h2>
                {data.decisionNote && <p>{data.decisionNote}</p>}
                <p className="sp-field-hint">Save the signed JSON for verification. {data.previewAllowed?'The current approval also permits saving the reviewed WAV.':'Receipt only. Ask the producer for the exact reviewed WAV.'}</p>
                {!!data.decisions?.length && <details><summary>Decision history · {data.decisions.length}</summary>
                  <ReviewHistory review={data} token={token} jump={(id,t)=>{show("Listen");if(id!==version.id){pending.current=undefined;setAudio(undefined);select(data.versions.findIndex(x=>x.id===id));seek(t)}else jump(t)}}/>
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
