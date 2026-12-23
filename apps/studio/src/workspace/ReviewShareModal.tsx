import { limits } from '../../../../packages/protocolLimits.ts'
import { PreviewPermission } from '@stemproof/ui'
import { Activity } from './Activity'
import { DeliveryStatus } from '@stemproof/ui'
import { useEffect, useRef, useState } from 'react'
import { Pagination, Select, SleevePrint, Unavailable, formatAudioTime, IconX, purchaseFileName, reviewStatus, fetchReview, usePagination, type ProducerReview, type ReviewLink } from '@stemproof/ui'
import { WorkspaceFile } from './WorkspaceFile'
import { renderMix, review } from '@stemproof/generated/stemproof.js'
import type { PayoutWallet } from '@stemproof/stellar'
import { audio, createReviewLink, enc, hex, listProducerReviews, revokeReviewLink, type Stem } from '../catalog/api'
import type { Journal } from '../catalog/payment'
import { encodeArrangement } from '../timeline/recipe'
import { versions, type MixVersion, type Project } from './store'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const recipe = (v: MixVersion) => encodeArrangement(v.arrangement, 0)

async function audition(v: MixVersion, catalog: Stem[]) {
  const sources = await Promise.all(v.stemIds.map((id, slot) => {
    const stem = catalog.find(s => s.id === id && s.grant.slot === slot && s.active !== false)
    if (!stem || stem.id === stem.grantSignature) throw Error('A preview is unavailable. Check the saved version.')
    return audio(stem)
  }))
  const bytes = recipe(v)
  const pcm = renderMix(bytes, sources[0]!.pcm, sources[1]!.pcm, sources[2]!.pcm).takePcm()
  const header = new DataView(new ArrayBuffer(44))
  header.setUint32(0, 0x52494646) // RIFF
  header.setUint32(4, pcm.length + 36, true)
  header.setUint32(8, 0x57415645) // WAVE
  header.setUint32(12, 0x666d7420) // fmt
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 2, true)
  header.setUint32(24, 48000, true)
  header.setUint32(28, 192000, true)
  header.setUint16(32, 4, true)
  header.setUint16(34, 16, true)
  header.setUint32(36, 0x64617461) // data
  header.setUint32(40, pcm.length, true)
  const wav = new Blob([header, new Uint8Array(pcm)], { type: 'audio/wav' })
  return {
    sourceProject: v.projectId, sourceVersion: v.id, versionNumber: v.versionNumber, label: v.label, notes: v.notes,
    recipeHex: hex(bytes), durationSeconds: v.arrangement.masterFrames / 48000, wav,
  }
}

type Props = {
  project: Project
  catalog: Stem[]
  wallet: PayoutWallet
  orders: Journal[]
  openProjects: () => void
  close: () => void
}

export function ReviewShareModal({ project, catalog, wallet, orders, openProjects, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [saved, setSaved] = useState<MixVersion[]>([])
  const [ids, select] = useState<string[]>([])
  const [previewAllowed,permit]=useState(false)
  const [hours, setHours] = useState(72)
  const [attachment, attach] = useState('')
  const [file, setFile] = useState<File>()
  const [link, setLink] = useState<ReviewLink>()
  const [rows, setRows] = useState<ProducerReview[]>([])
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [copied, copy] = useState(false)
  const savedPage = usePagination(saved, { defaultPageSize: 6, resetKey: project.id })
  const rowsPage = usePagination(rows, { defaultPageSize: 6, resetKey: project.id })
  // Show recent versions first, but preserve chronological delivery indexes.
  const selected = saved.filter(v => ids.includes(v.id)).reverse()
  const offPage = selected.filter(v => !savedPage.items.includes(v))
  const matches = selected.flatMap((v, deliveryIndex) => orders.filter(j =>
    j.account === wallet.account && j.proof && j.attempt?.stage === 'confirmed' &&
    j.stems.every((s, i) => s.id === v.stemIds[i]) && hex(encodeArrangement(j.mix, 0)) === hex(recipe(v)) &&
    (!v.brief || (v.brief.campaignId===j.brief.campaignId&&v.brief.recipientId===j.brief.recipientId&&v.brief.useAt===j.brief.useAt)) &&
    (!v.campaignName || v.campaignName === (j.campaignName ?? j.brief.label)) &&
    (!v.clientName || v.clientName === j.clientName)
  ).map(j => ({
    j, deliveryIndex, id: v.id + j.txHash,
    label: `V${v.versionNumber} · ${v.label} · ${j.brief.label} · ${j.txHash.slice(0, 8)}`,
  })))
  const match = matches.find(m => m.id === attachment)
  const deliveryVersion = match ? selected[match.deliveryIndex] : undefined
  const url = link ? location.origin + '/#review/' + link.token : ''
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    void versions(project.id).then(history => {
      setSaved(history)
      select(history.slice(0, 2).map(v => v.id))
    }).catch(() => fail('Could not read saved versions. Check browser storage.'))
    return () => node.close()
  }, [project.id])
  useEffect(() => {
    if (!link) return
    let current = true
    const refresh = async () => {
      try {
        const feedback = await fetchReview(link.token)
        if (current) setRows(old => [{ ...feedback, id: link.id, revoked: false }, ...old.filter(r => r.id !== link.id)])
      } catch (e) {
        if (!current) return
        if (e instanceof Unavailable) {
          setLink(undefined)
          copy(false)
          fail('This link has expired or been revoked.')
        } else fail('Live feedback unavailable. Refresh the list to check access.')
      }
    }
    void refresh()
    const timer = setInterval(refresh, 5000)
    return () => { current = false; clearInterval(timer) }
  }, [link])

  async function run(action: () => Promise<void>) {
    wait(true)
    fail('')
    try { await action() }
    catch (e) { fail(e instanceof Error ? e.message : 'Could not share this mix. Check the files and retry.') }
    finally { wait(false) }
  }
  async function share() {
    let delivery
    if (match && file) {
      const { j, deliveryIndex } = match
      const { policy, validators } = j.setup
      if (file.size > limits.wav) throw Error('Choose a private licensed WAV up to 96 MiB.')
      const bytes = await file.arrayBuffer()
      const { report, manifest } = JSON.parse(review(new Uint8Array(bytes), undefined, enc(j.brief), policy, validators))
      if (report.overall !== 'pass' || report.context.orderDigest !== j.digest ||
          manifest.edition.recipe !== hex(recipe(selected[deliveryIndex]!)))
        throw Error('This WAV does not match the selected version and license. Re-export it from your library.')
      const decoder = new TextDecoder()
      delivery = {
        file: new File([bytes], purchaseFileName(j.txHash, 'private'), { type: 'audio/wav' }), deliveryIndex, orderId: j.order.purchase.orderId, orderDigest: j.digest, txHash: j.txHash,
        briefJson: JSON.stringify(j.brief),
        reviewKitJson: JSON.stringify({ policy: decoder.decode(policy), validators: decoder.decode(validators) }),
      }
    }
    const previews = []
    for (const v of selected) previews.push(await audition(v, catalog))
    setLink(await createReviewLink(wallet, {
      projectTitle: project.title, campaignLabel: match?.j.brief.label ?? (selected.every(v => v.campaignName === selected[0]?.campaignName) ? selected[0]!.campaignName : ''),
      previewAllowed,expiresInHours: hours, versions: previews, ...(delivery && { delivery }),
    }))
  }
  return <dialog ref={dialog} className="fc-drawer pw-drawer" aria-label="Share client review link"
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <div className="sg-row md-heading">
      <h2>Share client review link</h2>
      <button className="fc-btn fc-btn-ghost fc-btn-sm" aria-label="Close review" disabled={busy} onClick={close}><IconX size={17} /></button>
    </div>
    <p className="sp-field-hint">{project.title}</p>
    <fieldset disabled={busy} className="sg-form">
      {link ? <>
        <p>Decision export · {link.previewAllowed?'Receipt and approved preview':'Receipt only'}</p>
        <div className="pw-inline">
          <label>Private link<input className="sp-input" readOnly value={url} onFocus={e => e.target.select()} /></label>
          <button className={secondary} onClick={() => run(async () => { await navigator.clipboard.writeText(url); copy(true) })}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <p className="sp-field-hint">Copy this link before closing. It won’t be shown again.</p>
      </> : saved.length ? <>
        <div className="pw-version-count"><strong>Saved versions</strong><span>{ids.length} selected · Up to 6</span></div>
        <ol className="pw-review-versions">{savedPage.items.map(v => <li key={v.id}>
          <label className="pw-choice"><input type="checkbox" checked={ids.includes(v.id)}
            disabled={ids.length >= 6 && !ids.includes(v.id)} onChange={e => {
              select(e.target.checked ? [...ids, v.id] : ids.filter(id => id !== v.id))
              attach(''); setFile(undefined)
            }} />
            <SleevePrint id={v.id} />
            <span>V{v.versionNumber} · {v.label}
              <small>{!ids.includes(v.id) ? 'Excluded' : v === deliveryVersion ? 'Licensed delivery' : 'Preview'} · {formatAudioTime(v.arrangement.masterFrames / 48000)}</small>
            </span>
          </label>
        </li>)}</ol>
        <Pagination
          compact
          page={savedPage.page}
          pageSize={savedPage.pageSize}
          totalItems={savedPage.totalItems}
          onPageChange={savedPage.setPage}
          label="Saved versions pagination"
          itemLabel={['version', 'versions']}
        />
        {offPage.length > 0 && (
          <p className="sp-field-hint" role="status">
            Also sharing {offPage.map(v => 'V' + v.versionNumber + ' · ' + v.label).join(', ')}
          </p>
        )}
        <PreviewPermission allowed={previewAllowed} set={permit}/>
<label>Expires after<Select value={hours} onChange={e => setHours(+e.target.value)}>
          {[1, 24, 72, 168, 336].map(h => <option key={h} value={h}>{h === 1 ? '1 hour' : h === 24 ? '1 day' : h / 24 + ' days'}</option>)}
        </Select></label>
        <label>Licensed delivery<Select value={attachment} onChange={e => { attach(e.target.value); setFile(undefined) }}>
          <option value="">Previews only</option>
          {matches.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </Select></label>
        {match ? <>
          <WorkspaceFile key={attachment} label="Private licensed WAV" hint="Private licensed WAV · Up to 96 MiB" accept=".wav" file={file} onChange={setFile}/>
          <p className="sp-field-hint">Anyone with this link can download the listening WAV and the private licensed WAV, including original recordings and agreements. Share only with the named recipient.</p>
          {deliveryVersion && selected.some(v => v.id !== deliveryVersion.id) &&
            <p className="sp-alert sp-alert-warn">Only V{deliveryVersion.versionNumber} · {deliveryVersion.label} is licensed here.
              {' '}Approving another version locks downloads until you share a matching license.</p>}
        </> : <p className="sp-field-hint">Anyone with the link can listen, comment and decide. Only matching purchases with verified evidence appear here.</p>}
        <button className="fc-btn fc-btn-primary" disabled={!ids.length || !!attachment && (!match || !file)} onClick={() => run(share)}>
          {busy ? 'Working…' : 'Create link'}
        </button>
      </> : <button className={secondary} onClick={openProjects}>Save a version in Projects</button>}
      {error && <p role="alert">{error}</p>}
      <h3>Client feedback</h3>
      <button className={secondary} onClick={() => run(async () => {
        const list = await listProducerReviews(wallet)
        setRows(list)
        if (!list.length) fail('No links for this wallet yet.')
      })}>Refresh all links with wallet</button>
      {rowsPage.items.map(r => {
        const tag = (id: string | null) => {
          const version = r.versions.find(v => v.id === id)
          return version ? `V${version.versionNumber} · ${version.label}` : undefined
        }
        const expired = Date.parse(r.expiresAt) <= Date.now()
        const mismatch = r.status === 'approved' && !!r.deliveryVersionId && r.decisionVersionId !== r.deliveryVersionId
        return <section className="pw-feedback" key={r.id}>
          <strong>{r.projectTitle}</strong>
          <p>{[reviewStatus[r.status], tag(r.decisionVersionId), r.decisionAuthor].filter(Boolean).join(' · ')}</p>
          <DeliveryStatus review={r} />
          {r.deliveryVersionId && <p className="sp-field-hint">Licensed delivery · {tag(r.deliveryVersionId)}</p>}
          {mismatch && <p className="sp-alert sp-alert-fail" role="alert">
            Approval mismatch. The client approved {tag(r.decisionVersionId)}, but the licensed delivery is {tag(r.deliveryVersionId)}.
            {' '}Send a new review link with the matching licensed version.
          </p>}
          {r.decisionNote && <p>{r.decisionNote}</p>}
          <Activity review={r}/>
          {r.comments.map(c => <p key={c.id}><b>{tag(c.versionId)} · {formatAudioTime(c.timestampMs / 1000)} · {c.authorName}</b> {c.body}</p>)}
          <div className="sg-row">
            <span className="sp-field-hint">{r.revoked ? 'Revoked' : (expired ? 'Expired ' : 'Expires ') + new Date(r.expiresAt).toLocaleString()}</span>
            {!r.revoked && !expired && <button className={secondary} onClick={() => run(async () => {
              await revokeReviewLink(wallet, r.id)
              if (link?.id === r.id) { setLink(undefined); copy(false) }
              setRows(old => old.map(item => item.id === r.id ? { ...item, revoked: true } : item))
            })}>Revoke link</button>}
          </div>
        </section>
      })}
      <Pagination
        compact
        page={rowsPage.page}
        pageSize={rowsPage.pageSize}
        totalItems={rowsPage.totalItems}
        onPageChange={rowsPage.setPage}
        label="Client feedback links pagination"
        itemLabel={['link', 'links']}
      />
    </fieldset>
  </dialog>
}
