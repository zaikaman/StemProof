import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { SleevePrint, StudioHeading } from '@stemproof/ui'
import { list, archiveMix } from '../timeline/projects'
import { allProjects, archiveQuick } from './store'
import './directory.css'

type Item = {
  revision: number
  archived: boolean
  id: string
  title: string
  campaign: string
  cover: string
  updated: number
  multi: boolean
}

export default function Projects() {
  const [archived, filter] = useState(false)
  const [notice, announce] = useState('')
  const [items, show] = useState<Item[]>()
  const [query, search] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    async function refresh() {
      const [quick, multi] = await Promise.allSettled([allProjects(), list(true)])
      if (!active) return
      const rows: Item[] = []
      if (quick.status === 'fulfilled')
        for (const p of quick.value)
          rows.push({
            revision: p.revision,
            archived: !!p.archivedAt,
            id: p.id,
            title: p.title,
            campaign: p.brief?.label || [p.clientName, p.campaignName].filter(Boolean).join(' · '),
            cover: p.stemIds[0] ?? p.id,
            updated: p.updatedAt,
            multi: false,
          })
      if (multi.status === 'fulfilled')
        for (const p of multi.value)
          if (!p.parent)
            rows.push({
              revision: p.revision,
              archived: !!p.archivedAt,
              id: p.id,
              title: p.name || 'Untitled mix',
              campaign:
                p.licensing.brief?.label || [p.licensing.client, p.licensing.campaign].filter(Boolean).join(' · '),
              cover: p.session.sources[0]?.id ?? p.id,
              updated: p.updated,
              multi: true,
            })
      fail(
        quick.status === 'rejected' || multi.status === 'rejected'
          ? 'Some projects could not be read. Check browser storage.'
          : '',
      )
      show(rows.sort((a, b) => b.updated - a.updated))
    }
    const changes = liveQuery(allProjects).subscribe({ next: refresh, error: refresh })
    window.addEventListener('stemproof-mix-saved', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      changes.unsubscribe()
      window.removeEventListener('stemproof-mix-saved', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const matches = items?.filter(
    (p) =>
      p.archived === archived &&
      [p.title, p.campaign, p.multi ? 'Multitrack Studio' : 'Quick mix']
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <StudioHeading
        title="Projects"
        actions={
          <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library">
            Purchased library
          </a>
        }
      >
        <p>Open a mix to manage its history. Wallet projects save automatically. Guest drafts stay on this device.</p>
      </StudioHeading>
      <section className="fc-band mix-directory">
        <div className="mix-paths">
          <a href="#studio">
            <strong>Quick mix</strong>Arrange and license drums, bass and keys.
          </a>
          <a href="#studio?mode=arrange">
            <strong>Multitrack Studio</strong>Layer stereo recordings, repeat clips and edit fades.
          </a>
        </div>
        <div className="fc-segmented">
          {[false, true].map((value) => (
            <button key={String(value)} aria-pressed={archived === value} onClick={() => filter(value)}>
              {value ? 'Archived' : 'Active'} ({items?.filter((p) => p.archived === value).length ?? 0})
            </button>
          ))}
        </div>
        <p className="sp-field-hint">
          Archiving keeps recordings, versions, purchases and review links. It does not free storage.
        </p>
        {notice && <p role="status">{notice}</p>}
        <input
          type="search"
          className="sp-input"
          aria-label="Search projects"
          placeholder="Search projects, clients or campaigns"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {error && <p role="alert">{error}</p>}
        {!matches?.length && (
          <p role="status">
            {!items
              ? 'Opening projects…'
              : query
                ? 'No matching projects.'
                : archived
                  ? 'No archived projects.'
                  : items.length
                    ? 'All projects are archived. Choose Archived to restore one.'
                    : 'No projects saved here yet.'}
          </p>
        )}
        {matches?.map((p) => (
          <div className="mix-project-row" key={p.id}>
            <a
              className="mix-entry"
              href={
                archived
                  ? undefined
                  : '#studio?' + (p.multi ? 'mode=arrange&' : '') + 'project=' + encodeURIComponent(p.id)
              }
            >
              <SleevePrint id={p.cover} />
              <span>
                <strong>{p.title}</strong>
                {p.campaign}
              </span>
              <span>
                {p.multi ? 'Multitrack Studio' : 'Quick mix'}
                <br />
                {new Date(p.updated).toLocaleString()}
              </span>
            </a>
            <button
              className="fc-btn fc-btn-secondary fc-btn-sm"
              aria-label={(archived ? 'Restore ' : 'Archive ') + p.title}
              onClick={async () => {
                try {
                  await (p.multi ? archiveMix : archiveQuick)(p.id, p.revision, !archived)
                  announce(
                    (archived ? 'Restored' : 'Archived') + ' on this device. Check wallet sync for other devices.',
                  )
                } catch {
                  fail('Could not save. Check storage and refresh for newer edits.')
                }
              }}
            >
              {archived ? 'Restore' : 'Archive'}
            </button>
          </div>
        ))}
      </section>
    </>
  )
}
