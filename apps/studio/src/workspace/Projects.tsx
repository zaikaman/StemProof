import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { SleevePrint, StudioHeading } from '@stemproof/ui'
import { list } from '../timeline/projects'
import { projects } from './store'
import './directory.css'

type Item = { id: string; title: string; campaign: string; cover: string; updated: number; multi: boolean }

export default function Projects() {
  const [items, show] = useState<Item[]>()
  const [query, search] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    async function refresh() {
      const [quick, multi] = await Promise.allSettled([projects(), list()])
      if (!active) return
      const rows: Item[] = []
      if (quick.status === 'fulfilled') for (const p of quick.value) rows.push({
        id: p.id, title: p.title, campaign: p.brief?.label || [p.clientName, p.campaignName].filter(Boolean).join(' · '),
        cover: p.stemIds[0] ?? p.id, updated: p.updatedAt, multi: false,
      })
      if (multi.status === 'fulfilled') for (const p of multi.value) if (!p.parent) rows.push({
        id: p.id, title: p.name || 'Untitled mix', campaign: p.licensing.brief?.label ||
          [p.licensing.client, p.licensing.campaign].filter(Boolean).join(' · '),
        cover: p.session.sources[0]?.id ?? p.id, updated: p.updated, multi: true,
      })
      fail(quick.status === 'rejected' || multi.status === 'rejected' ? 'Some projects could not be read. Check browser storage.' : '')
      show(rows.sort((a,b) => b.updated - a.updated))
    }
    const changes = liveQuery(projects).subscribe({ next: refresh, error: refresh })
    window.addEventListener('stemproof-mix-saved', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      changes.unsubscribe()
      window.removeEventListener('stemproof-mix-saved', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const matches = items?.filter(p => [p.title, p.campaign, p.multi ? 'Multitrack Studio' : 'Quick mix']
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <StudioHeading title="Projects" actions={<a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library">Purchased library</a>}>
      <p>Open a mix to manage its history. Wallet projects save automatically. Guest drafts stay on this device.</p>
    </StudioHeading>
    <section className="fc-band mix-directory">
      <div className="mix-paths">
        <a href="#studio"><strong>Quick mix</strong>Arrange and license drums, bass and keys.</a>
        <a href="#studio?mode=arrange"><strong>Multitrack Studio</strong>Layer stereo recordings, repeat clips and edit fades.</a>
      </div>
      <input type="search" className="sp-input" aria-label="Search projects" placeholder="Search projects, clients or campaigns"
        value={query} onChange={e => search(e.target.value)} />
      {error && <p role="alert">{error}</p>}
      {!matches?.length && <p role="status">{!items ? 'Opening projects…' : query ? 'No matching projects.' : 'No projects saved here yet.'}</p>}
      {matches?.map(p => <a className="mix-entry" key={p.id}
        href={'#studio?' + (p.multi ? 'mode=arrange&' : '') + 'project=' + encodeURIComponent(p.id)}>
        <SleevePrint id={p.cover} />
        <span><strong>{p.title}</strong>{p.campaign}</span>
        <span>{p.multi ? 'Multitrack Studio' : 'Quick mix'}<br/>{new Date(p.updated).toLocaleString()}</span>
      </a>)}
    </section>
  </>
}
