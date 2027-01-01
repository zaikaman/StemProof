import { DeliverySpec, type Request } from './DeliverySpec'
import { useEffect, useState } from 'react'
import { loadWasmModule } from '@stemproof/wasm-source'
import { recoveryFor } from './Findings'
import { IconChevronDown, IconFolder, Pagination, StatusBadge, usePagination } from '@stemproof/ui'
import { read, readWavForReview, type Inputs } from './files'
import { verify, verifyBatch } from './session'
import Worker from './worker?worker&inline'
import type { Check, Report } from './types'
import type { BackupMeta, Reply } from './worker'

function workerCall<T>(
  signal: AbortSignal,
  getWorker: () => { worker: Worker; initialized: boolean },
  dropWorker: () => void,
  build: (initialized: boolean) => Promise<{ message: unknown; transfer?: Transferable[] }>,
  accept: (data: Reply) => T | undefined,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const entry = getWorker()
    const { worker } = entry
    let done = false
    const finish = (value: T | Error) => {
      if (done) return
      done = true
      signal.removeEventListener('abort', onAbort)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      if (value instanceof Error) {
        dropWorker()
        reject(value)
      } else {
        entry.initialized = true
        resolve(value)
      }
    }
    const onAbort = () => finish(new Error('Aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    worker.onerror = worker.onmessageerror = () => finish(new Error('Worker failed'))
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const accepted = accept(data)
      if (accepted !== undefined) finish(accepted)
      else finish(new Error('Unexpected reply'))
    }
    void build(entry.initialized)
      .then(({ message, transfer }) => {
        if (done || signal.aborted) return
        if (transfer?.length) worker.postMessage(message, transfer)
        else worker.postMessage(message)
      })
      .catch(() => finish(new Error('Worker init failed')))
  })
}

function peekInWorker(
  header: Uint8Array,
  signal: AbortSignal,
  getWorker: () => { worker: Worker; initialized: boolean },
  dropWorker: () => void,
): Promise<string | null> {
  return workerCall(
    signal,
    getWorker,
    dropWorker,
    async (initialized) => ({
      message: { kind: 'peek', header, wasmModule: initialized ? undefined : await loadWasmModule() },
      transfer: [header.buffer],
    }),
    (data) => ('masterDigest' in data ? data.masterDigest : undefined),
  )
}

async function hashFileInWorker(
  file: File,
  signal: AbortSignal,
  getWorker: () => { worker: Worker; initialized: boolean },
  dropWorker: () => void,
): Promise<string> {
  const CHUNK_BYTES = 256 * 1024
  await workerCall(
    signal,
    getWorker,
    dropWorker,
    async (initialized) => ({
      message: { kind: 'hash-init', wasmModule: initialized ? undefined : await loadWasmModule() },
    }),
    (data) => ('hashAck' in data ? true : undefined),
  )
  for (let off = 0; off < file.size; off += CHUNK_BYTES) {
    signal.throwIfAborted()
    const end = Math.min(file.size, off + CHUNK_BYTES)
    const chunk = new Uint8Array(await file.slice(off, end).arrayBuffer())
    await workerCall(
      signal,
      getWorker,
      dropWorker,
      async () => ({ message: { kind: 'hash-update', chunk }, transfer: [chunk.buffer] }),
      (data) => ('hashAck' in data ? true : undefined),
    )
  }
  return workerCall(
    signal,
    getWorker,
    dropWorker,
    async () => ({ message: { kind: 'hash-finish' } }),
    (data) => ('sha256' in data ? data.sha256 : undefined),
  )
}

function verdict(report: Report) {
  const reasons = report.findings.filter((f) => f.status !== 'pass').map((f) => f.reason)
  if (reasons.includes('EVIDENCE_MISSING')) return 'Add the matching private backup'
  if (reasons.includes('MULTIPLE_BACKUPS_MATCH')) return 'Multiple backups match this audio. Attach one explicitly.'
  if (report.findings.some((f) => f.check === 'audio' && f.status === 'fail'))
    return 'Audio mismatch. Request the original master.'
  if (reasons.includes('CAMPAIGN_MISMATCH')) return 'Wrong campaign. Request the correct edition.'
  if (reasons.includes('RECIPIENT_MISMATCH')) return 'Wrong client. Request the correct edition.'
  if (reasons.includes('OUT_OF_SCOPE')) return 'Outside license dates. Check the intended use.'
  const issue = report.findings.find(f => f.check === 'edition' && f.status !== 'pass')
  if (issue) return issue.detail
  return recoveryFor(reasons)??'Open the result to inspect failed or missing checks.'
}
function status(report: Report | undefined, key: Check) {
  const rows = report?.findings.filter((f) => f.check === key) ?? []
  return rows.some((f) => f.status === 'fail')
    ? 'Fail'
    : rows.length && rows.every((f) => f.status === 'pass')
      ? 'Pass'
      : 'Unknown'
}
type Row = { frames?: number; master: File; backup?: File | undefined; name: string; report?: Report; message: string }
const path = (f: File) => f.webkitRelativePath || f.name
function matrix(report?: Report) {
  const edition = report?.findings.find(f => f.check === 'edition')
  return {
    campaign: status(report, 'scope'),
    payment: status(report, 'settlement'),
    approvedEdition: edition ? status(report, 'edition') : 'Unknown',
    deliver: report?.overall === 'fail' ? 'No' : report?.overall === 'pass' && edition?.status === 'pass' ? 'Yes' : 'Review',
  }
}
function exportBatch(rows: Row[], missing: string[]) {
  const data = {
    schema: 'stemproof/batch/1',
    missingEditions: missing,
    exportedAt: new Date().toISOString(),
    total: rows.length,
    eligible: rows.filter(r => r.report?.overall === 'pass').length,
    deliverable: rows.filter(r => matrix(r.report).deliver === 'Yes').length,
    results: rows.map(({ name, backup, message, report, frames }) => ({
      name, frames, ...matrix(report), backup: backup ? path(backup) : null, message, report: report ?? null,
    })),
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  link.download = 'stemproof-batch.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export function Batch({ files, open }: { files: Inputs; open: (input: Inputs) => void }) {
  const [filter, setFilter] = useState('all')
  const [attachments, attach] = useState(new Map<File, File>())
  const [selection, choose] = useState<File[]>([])
  const [campaign, setCampaign] = useState<{ schema: string; editions?: Request[] }>()
  const [rows, show] = useState<Row[]>([])
  const [error, fail] = useState('')
  const visible = rows.filter(row => filter === 'all' || (row.report?.overall ?? 'unknown') === filter)
  const batchPage = usePagination(visible, {
    defaultPageSize: 10,
    resetKey: `${filter}|${selection.length}`,
  })
  function reset(files: File[]) {
    attach(new Map())
    setFilter('all')
    choose(files)
  }
  const { brief, policy, validators } = files
  const ready = brief && policy && validators
  const masters = selection.filter((f) => /\.(wav|flac)$/i.test(f.name))
  const backups = selection.filter((f) => /\.stpf$/i.test(f.name))
  useEffect(() => {
    show([])
    setCampaign(undefined)
    fail('')
    if (!selection.length || !brief || !policy || !validators) return
    const controller = new AbortController()
    const { signal } = controller
    let entry: { worker: Worker; initialized: boolean } | undefined
    function drop() {
      entry?.worker.terminate()
      entry = undefined
    }
    const get = () => (entry ??= { worker: new Worker(), initialized: false })
    async function run() {
      const trust = {
        brief: await read(brief!, 'brief', signal),
        policy: await read(policy!, 'policy', signal),
        validators: await read(validators!, 'validators', signal),
      }
      try {
        const parsed = JSON.parse(new TextDecoder().decode(trust.brief))
        if (!signal.aborted) setCampaign(parsed)
      } catch { /* Rust reports invalid briefs for each file. */ }
      const backupMetaCache = new Map<File, BackupMeta>()
      const peekedOrphans = new Map<File, string | null>()
      const uniqueIndex = new Map<string, File[]>()
      let digestIndex: Map<string, File[]> | undefined
      async function lookupByDigest(masterDigest: string): Promise<File[]> {
        const cached = uniqueIndex.get(masterDigest)
        if (cached) return cached
        if (!digestIndex) {
          digestIndex = new Map()
          for (const stpf of backups) {
            const meta = backupMetaCache.get(stpf)
            let digest: string | null
            if (meta) {
              digest = meta.masterDigest
            } else if (peekedOrphans.has(stpf)) {
              digest = peekedOrphans.get(stpf)!
            } else {
              const header = new Uint8Array(await stpf.slice(0, 128 * 1024 + 32).arrayBuffer())
              digest = await peekInWorker(header, signal, get, drop)
              peekedOrphans.set(stpf, digest)
            }
            if (digest) {
              const list = digestIndex.get(digest) ?? []
              list.push(stpf)
              digestIndex.set(digest, list)
            }
          }
        }
        const candidates = digestIndex.get(masterDigest) ?? []
        if (candidates.length <= 1) {
          uniqueIndex.set(masterDigest, candidates)
          return candidates
        }
        const unique: File[] = []
        const seen = new Set<string>()
        for (const candidate of candidates) {
          let hash = backupMetaCache.get(candidate)?.sha256
          if (!hash) {
            hash = await hashFileInWorker(candidate, signal, get, drop)
            backupMetaCache.set(candidate, {
              masterDigest: peekedOrphans.get(candidate) ?? masterDigest,
              sha256: hash,
            })
          }
          if (!seen.has(hash)) {
            seen.add(hash)
            unique.push(candidate)
          }
        }
        uniqueIndex.set(masterDigest, unique)
        return unique
      }
      for (const f of masters) {
        const name = path(f)
        const override = attachments.get(f)
        const pairs = override ? [override] : selection.filter(
          (b) => path(b).toLowerCase() === name.toLowerCase().replace(/\.(wav|flac)$/, '.stpf'),
        )
        let row: Row
        try {
          if (pairs.length > 1) throw Error('Select just one matching backup.')
          const wav = await readWavForReview(f, signal)
          const wavSize = wav.byteLength
          let backupSize = 0
          let chosenBackup: File | undefined = pairs[0]
          const backup = chosenBackup ? await read(chosenBackup, 'backup', signal) : undefined
          if (backup) backupSize = backup.byteLength
          let report: Report
          let resultFrames = 0
          let digestNote = ''
          if (!chosenBackup && backups.length > 0) {
            const outcome = await verifyBatch({ wav, backup: undefined, hasBackups: true, ...trust }, signal, get, drop)
            if ('result' in outcome) {
              report = outcome.result.report
              resultFrames = outcome.result.audio ? outcome.result.audio.master.length / 2 : (outcome.result.frames ?? 0)
            } else {
              const matches = await lookupByDigest(outcome.needsBackup.masterDigest)
              if (matches.length === 1) {
                chosenBackup = matches[0]!
                const backupBytes = await read(chosenBackup, 'backup', signal)
                backupSize = backupBytes.byteLength
                const retried = await verify(
                  { wav: outcome.wav, backup: backupBytes, includeAudio: false, ...trust },
                  signal,
                  get,
                  drop,
                )
                report = retried.report
                resultFrames = retried.audio ? retried.audio.master.length / 2 : (retried.frames ?? outcome.needsBackup.frames)
                digestNote = ` (matched by audio digest to ${chosenBackup.name})`
              } else {
                const checked = await verify(
                  { wav: outcome.wav, backup: undefined, includeAudio: false, ...trust },
                  signal,
                  get,
                  drop,
                )
                report = checked.report
                resultFrames = checked.audio ? checked.audio.master.length / 2 : (checked.frames ?? outcome.needsBackup.frames)
                if (matches.length > 1) {
                  const names = matches.map((m) => m.name).join(', ')
                  report = {
                    ...report,
                    overall: 'unknown',
                    findings: [
                      {
                        check: 'structure',
                        target: 'package',
                        status: 'unknown',
                        reason: 'MULTIPLE_BACKUPS_MATCH',
                        detail: `Multiple distinct .stpf backups match this audio digest (${names}). Attach one explicitly.`,
                        expected: '1 matching backup',
                        actual: matches.map((m) => m.name),
                      },
                      ...report.findings.filter((item) => item.check !== 'structure'),
                    ],
                  }
                }
              }
            }
          } else {
            const withBackupMeta = Boolean(chosenBackup && backups.length > 0)
            const outcome = await verifyBatch(
              { wav, backup, hasBackups: backups.length > 0, withBackupMeta, ...trust },
              signal,
              get,
              drop,
            )
            if (!('result' in outcome)) throw Error('Unexpected batch reply.')
            if (chosenBackup && outcome.result.backupMeta) {
              backupMetaCache.set(chosenBackup, outcome.result.backupMeta)
            }
            report = outcome.result.report
            resultFrames = outcome.result.audio ? outcome.result.audio.master.length / 2 : (outcome.result.frames ?? 0)
          }
          if (wavSize > 16 * 1024 * 1024 || backupSize > 16 * 1024 * 1024) drop()
          const frames = resultFrames
          const edition = report.findings.find(f => f.check === 'edition')
          const baseMessage = report.overall !== 'pass' ? verdict(report)
            : edition?.detail ?? 'Eligible for this brief. Load a delivery brief to confirm the edition.'
          row = { master: f, backup: chosenBackup, name, report, frames, message: baseMessage + digestNote }
        } catch (e) {
          row = { master: f, backup: pairs[0], name, message: e instanceof Error ? e.message : 'Cannot read file.' }
        }
        if (signal.aborted) return
        show((old) => [...old, row])
      }
    }
    void run()
      .catch(() => {
        if (!signal.aborted) fail('Check the supplied brief and trust files.')
      })
      .finally(drop)
    return () => {
      controller.abort()
      drop()
    }
  }, [selection, attachments, brief, policy, validators])
  const complete = rows.length > 0 && rows.length === masters.length && ready
  const validBrief = complete && rows.some(r => r.report?.findings.some(f => f.check === 'edition'))
  const missing = validBrief && campaign?.schema === 'stemproof/brief/2' && Array.isArray(campaign.editions)
    ? campaign.editions.filter(e => !rows.some(r => r.report?.context.editionDigest === e.editionDigest &&
        r.frames === e.frames && status(r.report, 'audio') === 'Pass')).map(e => e.label)
    : []
  function pick(input: HTMLInputElement) {
    reset(Array.from(input.files ?? []).filter((f) => /\.(wav|flac|stpf)$/i.test(f.name)))
    input.value = ''
  }
  return (
    <details className="batch-check vt-strip">
      <summary>
        <IconFolder size={15} className="vt-row-icon" />
        <span>Check a folder of masters</span>
        <IconChevronDown size={15} className="vt-chevron" />
      </summary>
      <div className="vt-body">
        <p>
          Use the current brief, policy and validators. Pair each WAV with a same-name .stpf backup when
          needed. Checks run locally. Opening a result replaces the current masters. Reports include filenames and payment details.
        </p>
        <div className="batch-actions">
          <label className="fc-btn fc-btn-secondary fc-btn-sm">
            Choose folder
            <input
              type="file"
              multiple
              ref={(n) => {
                n?.setAttribute('webkitdirectory', '')
              }}
              onChange={(e) => pick(e.target)}
            />
          </label>
          <label className="fc-btn fc-btn-secondary fc-btn-sm">
            Choose files
            <input type="file" multiple accept=".wav,.flac,.stpf" onChange={(e) => pick(e.target)} />
          </label>
          {!!masters.length && <select className="sp-input" aria-label="Filter batch results" value={filter}
            onChange={e => setFilter(e.target.value)}>
            <option value="all">All results</option>
            <option value="pass">Eligible</option>
            <option value="fail">Failed</option>
            <option value="unknown">Unresolved</option>
          </select>}
          {rows.length > 0 && rows.length === masters.length && ready && (
            <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => exportBatch(rows, missing)}>
              Export combined report (JSON)
            </button>
          )}
          {!!selection.length && (
            <button className="fc-btn fc-btn-ghost fc-btn-sm" onClick={() => reset([])}>
              Clear
            </button>
          )}
        </div>
        <p role="status" className="batch-status">
          {error ||
            (!ready
              ? 'Add brief, policy and validators to start.'
              : !masters.length
                ? 'Select WAV files to compare.'
                : rows.length +
                  ' of ' +
                  masters.length +
                  ' checked · ' +
                  rows.filter((r) => r.report?.overall === 'pass').length +
                  ' eligible · ' + rows.filter(r => matrix(r.report).deliver === 'Yes').length + ' ready to deliver')}
        </p>
        {complete && campaign?.schema === 'stemproof/brief/1' && <DeliverySpec rows={rows} campaign={campaign} />}
        {missing.length > 0 && (
          <p className="sp-alert sp-alert-fail batch-missing" role="status">
            Missing requested audio · {missing.join(', ')}
          </p>
        )}
        {rows.length > 0 && (
          <div className="batch-matrix-head">
            <h3>Delivery verification matrix</h3>
            <span className="batch-matrix-count">{visible.length} {visible.length === 1 ? 'file' : 'files'}</span>
          </div>
        )}
        {rows.length > 0 && !visible.length && <p>No results match this filter.</p>}
        {batchPage.items.map((r, i) => {
          const result = matrix(r.report)
          const checkTone = (s: string): 'pass' | 'fail' | 'unknown' =>
            s === 'Pass' ? 'pass' : s === 'Fail' ? 'fail' : 'unknown'
          return (
            <article className="batch-row" key={r.name + '-' + (batchPage.startIndex + i)}>
              <div className="batch-row-head">
                <strong className="batch-row-title">{r.name}</strong>
                <div className="batch-row-actions">
                  {r.backup && <span className="batch-row-evidence">Evidence · {r.backup.name}</span>}
                  {r.report?.overall !== 'pass' && (
                    <label className="batch-attach fc-btn fc-btn-secondary fc-btn-sm">
                      {r.backup ? 'Replace evidence' : 'Attach evidence'}
                      <input type="file" accept=".stpf" aria-label={'Attach evidence to ' + r.name} onChange={e => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (!file) return
                        attach(new Map(attachments).set(r.master, file))
                        setFilter('all')
                      }} />
                    </label>
                  )}
                  {r.report && brief && policy && validators && (
                    <button className="fc-btn fc-btn-secondary fc-btn-sm"
                      aria-label={'Open result for ' + r.name} onClick={event => {
                        const panel = event.currentTarget.closest('details')
                        if (panel) panel.open = false
                        open({
                          brief, policy, validators, 'wav-a': r.master, ...(r.backup && { 'backup-a': r.backup }),
                        })
                      }}>Open result</button>
                  )}
                </div>
              </div>
              <div className="batch-row-checks">
                <StatusBadge tone={checkTone(result.campaign)}>Campaign &amp; rights · {result.campaign}</StatusBadge>
                <StatusBadge tone={checkTone(result.payment)}>Payment · {result.payment}</StatusBadge>
                <StatusBadge tone={checkTone(result.approvedEdition)}>Approved edition · {result.approvedEdition}</StatusBadge>
                <StatusBadge tone={result.deliver === 'Yes' ? 'pass' : result.deliver === 'No' ? 'fail' : 'unknown'}>Deliver · {result.deliver}</StatusBadge>
                <span className="batch-audio-pill">Audio · {status(r.report, 'audio')}{!!r.frames && ' · ' + Number((r.frames / 48000).toFixed(6)) + ' s'}</span>
              </div>
              <span className="batch-row-verdict" data-pass={result.deliver === 'Yes'}>{r.message}</span>
              {r.report && r.report.overall !== 'pass' && (
                <details>
                  <summary>Recovery steps</summary>
                  {[...new Set(r.report.findings.filter(f => f.status !== 'pass').map(f => f.reason))].map(code => (
                    <p key={code}>{code} · {recoveryFor([code]) ?? 'Open the result and ask the producer for the original evidence.'}</p>
                  ))}
                </details>
              )}
            </article>
          )
        })}
        <Pagination
          page={batchPage.page}
          pageSize={batchPage.pageSize}
          totalItems={batchPage.totalItems}
          onPageChange={batchPage.setPage}
          pageSizeOptions={[10, 25, 50]}
          onPageSizeChange={batchPage.setPageSize}
          label="Batch results pagination"
          itemLabel={['result', 'results']}
        />
      </div>
    </details>
  )
}
