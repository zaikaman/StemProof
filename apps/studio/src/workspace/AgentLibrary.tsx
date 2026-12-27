import { useEffect, useState } from 'react'
import { IconDownload, Spinner, StatusBadge } from '@stemproof/ui'
import { channel, duration, importRecording } from '../audio/arrange'
import { db } from '../orders/db'
import { formatXlm } from '../orders/money'
import { fresh, list, projectWriter } from '../timeline/projects'
import { RATE } from '../timeline/units'
import { verifyProcurementReceipt, type AgentFetch } from '../supervisor/agentClient'
import { loadStems, type AgentMix, type AgentStem } from '../supervisor/agentMix'
import { flushWorkspace } from './flush'

type Group = { plan?: AgentMix; stems: AgentStem[] }

function groupPurchases(plans: AgentMix[], stems: AgentStem[]): Group[] {
  const included = new Set<AgentStem>()
  const groups: Group[] = []
  for (const plan of plans.sort((a, b) => b.created - a.created)) {
    const rows = plan.sources.map(source => stems.find(s => s.smartAccount === plan.smartAccount && s.source === source))
    if (!rows.every((s): s is AgentStem => !!s)) continue
    rows.forEach(s => included.add(s))
    groups.push({ plan, stems: rows })
  }
  for (const stem of stems) if (!included.has(stem)) groups.push({ stems: [stem] })
  return groups
}

async function original(stem: AgentStem, fetcher: AgentFetch) {
  const response = await fetcher('/api/v4/agent-pay/library/' + stem.id + '/' + stem.source)
  if (!response.ok) throw Error('Cannot open ' + stem.title + '. Check its receipt in Supervisor.')
  const file = new File([await response.blob()], stem.title + '.wav', { type: 'audio/wav' })
  const recording = await importRecording(file)
  if (recording.id !== stem.source) throw Error('Audio does not match the signed order for ' + stem.title)
  return { file, recording: { ...recording, purchase: {
    txHash: stem.txHash, flags: stem.flags, until: stem.until, artist: stem.artist,
  } } }
}

import { recoverPayments } from '../supervisor/paymentRecovery'

export default function AgentLibrary({ wallet, fetcher, onCount }: {
  wallet: string; fetcher: AgentFetch; onCount: (count: number) => void
}) {
  const [groups, show] = useState<Group[]>([])
  const [loading, load] = useState(true)
  const [error, report] = useState('')
  const [busy, work] = useState('')
  const [reload, refresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    async function update() {
      try {
        const plans = await db.agentMixes.where('wallet').equals(wallet).toArray()
        await recoverPayments(wallet, fetcher, signal).catch(e => {
          if (!signal.aborted) report(e instanceof Error ? e.message : 'Check the previous payment before paying again.')
        })
        const stems = await loadStems(fetcher, signal)
        if (signal.aborted) return
        show(groupPurchases(plans, stems))
        onCount(stems.length)
        load(false)
        const pending = new Set(stems.filter(s => s.state === 'verifying').map(s => s.id))
        if (!pending.size) return
        let changed = false
        for (const id of pending) {
          const result = await verifyProcurementReceipt(id, AbortSignal.any([signal, AbortSignal.timeout(20000)]), fetcher)
          if (result.state !== 'verifying') changed = true
        }
        if (!signal.aborted) timer = window.setTimeout(update, changed ? 0 : 12000)
      } catch {
        if (!signal.aborted) {
          report('Could not check Supervisor orders. Refresh before making another payment.')
          load(false)
        }
      }
    }
    void update()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [wallet, fetcher, onCount, reload])

  async function run(key: string, task: () => Promise<void>) {
    work(key)
    report('')
    try { await task() } catch (e) { report(e instanceof Error ? e.message : 'Cannot open this purchase.') }
    finally { work('') }
  }

  async function open({ plan, stems }: Group) {
    await flushWorkspace()
    const saved = plan?.projectId && (await list()).find(p => p.id === plan.projectId)
    if (saved) {
      location.hash = 'studio?project=' + saved.id
      return
    }
    const sources = []
    for (const stem of stems) sources.push((await original(stem, fetcher)).recording)
    const session = {
      sources,
      tracks: plan?.tracks ?? sources.map(channel),
      clips: plan?.clips ?? [{ source: 0, track: 0, from: 0, start: 0, to: stems[0]!.frames }],
    }
    const project = { ...fresh(), name: stems.map(s => s.title).join(' / ').slice(0, 70), session }
    await projectWriter()(project)
    if (plan) {
      await db.agentMixes.update(plan.id, { projectId: project.id })
      plan.projectId = project.id
    }
    location.hash = 'studio?project=' + project.id
  }

  return <>
    {loading && <p role="status" className="fc-band">Checking Supervisor purchases…</p>}
    {error && <div role="alert" className="sp-alert">{error} <button className="fc-btn fc-btn-secondary fc-btn-sm"
      onClick={() => { report(''); refresh(n => n + 1) }}>Refresh</button></div>}
    {groups.map(group => {
      const { stems, plan } = group
      const ready = stems.every(s => s.state === 'approved')
      const blocked = stems.some(s => !['approved', 'verifying'].includes(s.state))
      const key = plan?.id ?? stems[0]!.id + stems[0]!.source
      const seconds = (plan ? duration(plan) : stems[0]!.frames) / RATE
      return <section key={key} className="lib-section agent-purchase" aria-label="Supervisor purchase">
        <div className="sg-row">
          <h2>{stems.length > 1 ? 'Supervisor mix' : stems[0]!.title} · {Number(seconds.toFixed(2))} s</h2>
          <StatusBadge tone={ready ? 'pass' : blocked ? 'fail' : 'warn'}>{ready ? 'Verified' : blocked ? 'Needs review' : 'Verifying receipt'}</StatusBadge>
          <button type="button" className="fc-btn fc-btn-primary" disabled={!ready || !!busy}
            onClick={() => void run(key, () => open(group))}>{busy === key && <Spinner size={14} />}Open in Studio</button>
        </div>
        {!ready && <p role="status">{blocked ? 'Open Supervisor to inspect the findings. No additional payment is needed.' :
          'Payment received. The WAVs unlock automatically after Stellar publishes the receipt. This usually takes 1–5 minutes.'}</p>}
        <div className="sp-card">
          {stems.map(stem => <div key={stem.source} className="agent-stem">
            <div><strong>{stem.title}</strong><span>{stem.artist} · {(stem.frames / RATE).toFixed(2)} s</span></div>
            <span>{formatXlm(stem.price)} XLM</span>
            <button type="button" aria-label={'Download ' + stem.title + ' WAV'} className="fc-btn fc-btn-secondary fc-btn-sm"
              disabled={!!busy || stem.state !== 'approved'} onClick={() => void run(stem.source, async () => {
                const { file } = await original(stem, fetcher)
                const a = document.createElement('a')
                a.href = URL.createObjectURL(file)
                a.download = file.name
                a.click()
                setTimeout(() => URL.revokeObjectURL(a.href), 30000)
              })}><IconDownload size={14}/>WAV</button>
          </div>)}
        </div>
        <details><summary>Payment details</summary>
          {Array.from(new Set(stems.map(s => s.txHash))).map(hash => <p key={hash}>Stellar Testnet · {hash}</p>)}
        </details>
      </section>
    })}
  </>
}
