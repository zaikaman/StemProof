import { useEffect, useState } from 'react'
import {
  IconClock,
  IconInfo,
  IconLayers,
  Pagination,
  SleevePrint,
  SoundField,
  StatusBadge,
  StudioHeading,
  usePagination,
} from '@stemproof/ui'
import { duration } from '../audio/arrange'
import { RecordingCover } from '../catalog/RecordingCover'
import { Overview } from '../timeline/Overview'
import { list, archiveMix, type Stored } from '../timeline/projects'
import './directory.css'

type Item = {
  revision: number
  archived: boolean
  id: string
  title: string
  campaign: string
  cover: string
  updated: number
  session: Pick<Stored['session'], 'clips' | 'tracks'>
  sources: Stored['session']['sources']
  trackCount: number
  clipCount: number
  localCount: number
  durationSeconds: number
  versionCount: number
}

function ProjectArt({ sources, cover }: { sources: Stored['session']['sources']; cover: string }) {
  const shown = sources.slice(0, 3)
  if (shown.length <= 1) {
    const first = shown[0]
    return (
      <div className="proj-art proj-art-single" aria-hidden="true">
        {first?.listing ? (
          <RecordingCover stem={first.listing} />
        ) : (
          <SleevePrint id={first?.id ?? cover} />
        )}
      </div>
    )
  }
  return (
    <div className="proj-art" aria-hidden="true">
      <div className="proj-art-stack" data-count={shown.length}>
        {shown.map((s, i) => (
          <div className="proj-art-tile" key={s.id + '-' + i}>
            {s.listing ? <RecordingCover stem={s.listing} /> : <SleevePrint id={s.id} />}
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Projects({ onArchive }: { onArchive: (id: string) => void }) {
  const [archived, filter] = useState(false)
  const [notice, announce] = useState('')
  const [items, show] = useState<Item[]>()
  const [query, search] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    async function refresh() {
      const rows: Item[] = []
      try {
        const all = await list(true)
        const versions = new Map<string, number>()
        for (const r of all) {
          if (r.parent) versions.set(r.parent, (versions.get(r.parent) ?? 0) + 1)
        }
        for (const p of all) {
          if (!p.parent) {
            const localCount = p.session.sources.filter((s) => !s.listing).length
            rows.push({
              revision: p.revision,
              archived: !!p.archivedAt,
              id: p.id,
              title: p.name || 'Untitled mix',
              campaign:
                p.licensing.brief?.label || [p.licensing.client, p.licensing.campaign].filter(Boolean).join(' · '),
              cover: p.session.sources[0]?.id ?? p.id,
              updated: p.updated,
              session: { clips: p.session.clips, tracks: p.session.tracks },
              sources: p.session.sources,
              trackCount: p.session.tracks.length,
              clipCount: p.session.clips.length,
              localCount,
              durationSeconds: duration(p.session) / 48000,
              versionCount: versions.get(p.id) ?? 0,
            })
          }
        }
        if (!active) return
        fail('')
      } catch {
        if (active) fail('Could not read projects. Check browser storage.')
        return
      }
      show(rows.sort((a, b) => b.updated - a.updated))
    }
    void refresh()
    window.addEventListener('stemproof-mix-saved', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('stemproof-mix-saved', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const term = query.trim().toLowerCase()
  const activeCount = items?.filter((p) => !p.archived).length ?? 0
  const archivedCount = items?.filter((p) => p.archived).length ?? 0
  const matches = items?.filter(
    (p) =>
      p.archived === archived &&
      [p.title, p.campaign]
        .join(' ')
        .toLowerCase()
        .includes(term),
  )
  const projectsPage = usePagination(matches ?? [], {
    defaultPageSize: 10,
    resetKey: `${archived}|${term}`,
  })
  const hasAny = !!items && items.length > 0
  return (
    <>
      <StudioHeading
        title="Projects"
        actions={
          <div className="library-recovery-tools">
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library">
              Purchased library
            </a>
            <a className="fc-btn fc-btn-primary fc-btn-sm" href="#studio">
              <IconLayers size={15} />
              Open Studio
            </a>
          </div>
        }
      >
        <p>Open a mix to manage its history. Wallet projects save automatically. Guest drafts stay on this device.</p>
      </StudioHeading>

      <div className="fc-band proj-bar">
        <div className="proj-tools">
          <div className="proj-search-wrap">
            <svg
              className="proj-search-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="search"
              className="sp-input"
              aria-label="Search projects"
              placeholder="Search projects, clients or campaigns"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          {term && (
            <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => search('')}>
              Clear search
            </button>
          )}
          {matches && (
            <span className="proj-count" role="status">
              {matches.length} {matches.length === 1 ? 'project' : 'projects'}
            </span>
          )}
        </div>
        <div className="fc-segmented" role="group" aria-label="Project status">
          {[false, true].map((value) => (
            <button key={String(value)} type="button" aria-pressed={archived === value} onClick={() => filter(value)}>
              {value ? 'Archived' : 'Active'} ({value ? archivedCount : activeCount})
            </button>
          ))}
        </div>
      </div>

      <div className="proj-feedback">
        {notice && <p className="proj-notice" role="status">{notice}</p>}
        {error && <p className="sp-alert sp-alert-fail" role="alert">{error}</p>}
      </div>

      {items && !hasAny && !term ? (
        <section className="sp-card studio-start">
          <SoundField scene="projects" />
          <div className="sg-form">
            <h2>No projects saved here yet.</h2>
            <p>Layer stereo recordings, repeat clips and edit fades in Studio. Wallet projects save automatically.</p>
            <div className="sg-row">
              <a className="fc-btn fc-btn-primary" href="#studio">
                <IconLayers size={16} />
                Open Studio
              </a>
              <a className="fc-btn fc-btn-secondary" href="#marketplace">
                Browse marketplace
              </a>
            </div>
          </div>
        </section>
      ) : (
        <section className="proj-console" aria-label={archived ? 'Archived projects' : 'Active projects'}>
          {!matches?.length ? (
            <div className="proj-empty-panel">
              <p role="status">
                {!items
                  ? 'Opening projects…'
                  : term
                    ? 'No matching projects.'
                    : archived
                      ? 'No archived projects.'
                      : items.length
                        ? 'All projects are archived. Choose Archived to restore one.'
                        : 'No projects saved here yet.'}
              </p>
              {term ? (
                <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => search('')}>
                  Clear search
                </button>
              ) : !archived && archivedCount > 0 ? (
                <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => filter(true)}>
                  Show archived
                </button>
              ) : null}
            </div>
          ) : (
            <>
            {projectsPage.items.map((p) => {
              const allCatalog = p.sources.length > 0 && p.localCount === 0
              return (
                <div className="mix-project-row proj-row" data-archived={String(p.archived)} key={p.id}>
                  <a
                    className="mix-entry proj-entry"
                    href={archived ? undefined : '#studio?project=' + encodeURIComponent(p.id)}
                  >
                    <ProjectArt sources={p.sources} cover={p.cover} />
                    <div className="proj-info">
                      <div className="proj-title-row">
                        <strong className="proj-title">{p.title}</strong>
                        {p.archived ? (
                          <StatusBadge tone="neutral">Archived</StatusBadge>
                        ) : p.localCount > 0 ? (
                          <StatusBadge tone="warn">
                            {p.localCount === 1 ? '1 local' : p.localCount + ' local'}
                          </StatusBadge>
                        ) : allCatalog ? (
                          <StatusBadge tone="pass">Catalog stems</StatusBadge>
                        ) : null}
                      </div>
                      <span className={p.campaign ? 'proj-campaign' : 'proj-campaign proj-campaign-empty'}>
                        {p.campaign || 'No campaign brief yet'}
                      </span>
                      <div className="proj-specs">
                        {p.versionCount > 0 && (
                          <span className="proj-spec-pill">
                            {p.versionCount === 1 ? '1 version' : p.versionCount + ' versions'}
                          </span>
                        )}
                        <span>
                          {p.sources.length === 1 ? '1 recording' : p.sources.length + ' recordings'}
                        </span>
                        <span className="proj-spec-item">
                          <IconClock size={12} />
                          {new Date(p.updated).toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="proj-timeline" aria-hidden="true">
                      {p.clipCount > 0 ? (
                        <div className="proj-timeline-lane">
                          <Overview session={p.session} />
                        </div>
                      ) : (
                        <div className="proj-timeline-empty">Empty timeline</div>
                      )}
                      <div className="proj-timeline-foot">
                        <span>
                          {p.trackCount === 1 ? '1 track' : p.trackCount + ' tracks'} ·{' '}
                          {p.clipCount === 1 ? '1 clip' : p.clipCount + ' clips'}
                        </span>
                        <span>{p.durationSeconds > 0 ? p.durationSeconds.toFixed(1) + 's' : '0.0s'}</span>
                      </div>
                    </div>
                  </a>
                  <div className="proj-actions">
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      aria-label={(archived ? 'Restore ' : 'Archive ') + p.title}
                      onClick={async () => {
                        try {
                          await archiveMix(p.id, p.revision, !archived)
                          if (!archived) onArchive(p.id)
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
                </div>
              )
            })}
            <div className="proj-pagination-wrap">
              <Pagination
                page={projectsPage.page}
                pageSize={projectsPage.pageSize}
                totalItems={projectsPage.totalItems}
                onPageChange={projectsPage.setPage}
                pageSizeOptions={[10, 20, 50]}
                onPageSizeChange={projectsPage.setPageSize}
                label="Projects pagination"
                itemLabel={['project', 'projects']}
              />
            </div>
            </>
          )}
        </section>
      )}

      <p className="proj-footnote">
        <IconInfo size={14} />
        <span>Archiving keeps recordings, versions, purchases and review links. It does not free storage.</span>
      </p>
    </>
  )
}
