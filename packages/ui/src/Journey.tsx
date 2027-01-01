import {shortcuts} from './shortcuts'
import { useRef, useState, type ReactNode } from 'react'
import { IconChevronDown, IconShieldCheck, IconX } from './Icons'
import { rootHref } from './site'
import type { NavGroup } from './AppShell'

const symbols = {
  code: 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  home: 'M3 10 12 3l9 7v11h-7v-7h-4v7H3Z',
  edit: 'M3 9v6m4-10v14m5-17v20m5-17v14m4-10v6',
  team: 'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2a8 5 0 0 1 16 0v2m-1-17a4 4 0 0 1 0 8m2 3q3 1 3 6',
  reviewer: 'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2a8 5 0 0 1 11-4.6m1 3.6 3 3 5-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  record:
    'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-7 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 12a7 7 0 0 1 7-7m7 7a7 7 0 0 1-7 7',
  marketplace:
    'M3 7h18l-1.5 11.5a2 2 0 0 1-2 1.5h-11a2 2 0 0 1-2-1.5L3 7Zm4 0V5a5 5 0 0 1 10 0v2',
  supervisor: 'M21 11a9 9 0 0 1-9 9H4l1.6-3.4A9 9 0 1 1 21 11ZM8 10v3m4-6v9m4-7v5',
  studio: 'M6 4v16M12 4v16M18 4v16M4 14h4M10 8h4M16 15h4',
  projects: 'M3 6h7l2 2h9v11H3Z',
  library: 'M4 4v16M9 4v16M14 5l5 15',
  dashboard:
    'M4 19h16M7 16V9m5 7V5m5 11v-4',
}
export function SymbolIcon({ name }: { name: keyof typeof symbols }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={symbols[name]} />
    </svg>
  )
}

const sections: Array<{ title: string; items: Array<{ id: string; label: string; icon: ReactNode }> }> = [
  {
    title: 'Produce',
    items: [
      { id: 'marketplace', label: 'Marketplace', icon: <SymbolIcon name="marketplace" /> },
      { id: 'supervisor', label: 'Supervisor', icon: <SymbolIcon name="supervisor" /> },
      { id: 'studio', label: 'Studio', icon: <SymbolIcon name="studio" /> },
      { id: 'projects', label: 'Projects', icon: <SymbolIcon name="projects" /> },
      { id: 'campaigns', label: 'Campaigns', icon: <SymbolIcon name="team" /> },
      { id: 'library', label: 'Library', icon: <SymbolIcon name="library" /> },
    ],
  },
  {
    title: 'Release',
    items: [
      { id: 'publish', label: 'Publish', icon: <SymbolIcon name="record" /> },
      { id: 'dashboard', label: 'Dashboard', icon: <SymbolIcon name="dashboard" /> },
    ],
  },
  {
    title: 'Verification',
    items: [
      { id: 'verify', label: 'Verify', icon: <IconShieldCheck /> },
      { id: 'listen', label: 'Demo', icon: <SymbolIcon name="edit" /> },
      { id: 'developers', label: 'Developers', icon: <SymbolIcon name="code" /> },
    ],
  },
]

const rootRoutes = new Set(['verify', 'listen', 'developers'])

export function navigation(active: string): NavGroup[] {
  return sections.map((section) => ({
    title: section.title,
    items: section.items.map((item) => ({
      ...item,
      active: item.id === active,
      href: rootRoutes.has(item.id) ? rootHref('#' + item.id) : '#' + item.id,
    })),
  }))
}
const topics: [string, string][] = [
  ['Mixer keyboard shortcuts',shortcuts.map(s=>s.label+' · '+s.action+' ('+s.scope+')').join('. ')],
  [
    'Find a recording',
    'Use Filters for tempo, key, price and edit permissions. The heart saves favorites locally. Collect groups stems by project. Add to Studio lets you choose the current project or start a new one.',
  ],
  [
    'Publish a recording',
    'Check the preview, price, edit permissions and dates. Sign with your payout wallet. The listing shows your marked preview, terms and payout address. Buyers unlock the original after settlement.',
  ],
  [
    'Manage your recordings',
    'Open Dashboard with your payout wallet to review Testnet sales and edit your public profile. Unlist a recording to stop future catalog sales. Publish an updated version to change terms while keeping earlier licenses intact.',
  ],
  [
    'Mix and pay',
    'Add catalog previews to Studio. Check the arrangement against each signed rule. Swap conflicting stems before checkout. Self-owned stems cost 0 XLM. Review external payouts before signing. Keep this browser for recovery while the archive catches up.',
  ],
  [
    'Save and share',
    'Open a saved mix in Projects. Use Mix projects in Studio to manage versions. Client review creates an expiring link. Anyone with the link can access the material you attach. Revoke the link to stop future access.',
  ],
  [
    'Verify offline',
    'Use the private licensed WAV or listening WAV with its matching private evidence backup (.stpf). Get the brief and trust inputs independently. A pass confirms the evidence for that use. It cannot establish copyright ownership.',
  ],
]
export function Help({ onTutorial }: { onTutorial?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, set] = useState('')
  const [openTopic, setOpenTopic] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<string[]>([])
  const hits = topics.filter((t) => t.join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  return (
    <>
      <button
        data-help
        className="fc-btn fc-btn-secondary"
        onClick={() => {
          set('')
          setCollapsed([])
          dialog.current?.showModal()
          dialog.current?.querySelector('input')?.focus()
        }}
      >
        Help
      </button>
      <dialog
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            dialog.current?.close()
          }
        }}
        ref={dialog}
        className="sp-guide"
        aria-label="StemProof help"
      >
        <div className="flex items-center justify-between gap-3">
          <h2>How can we help?</h2>
          <button
            type="button"
            aria-label="Close help"
            className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
            onClick={() => dialog.current?.close()}
          >
            <IconX size={15} />
          </button>
        </div>
        <input
          className="sp-input my-4"
          type="search"
          aria-label="Search help"
          placeholder="Search by task or file type"
          value={query}
          onChange={(e) => { set(e.target.value); setCollapsed([]) }}
        />
        {onTutorial && !query.trim() && <button type="button" className="tu-help" onClick={() => {
          dialog.current?.close()
          onTutorial()
        }}>Open tutorials <SymbolIcon name="arrow" /></button>}
        {hits.map(([title, body]) => {
          const open = query.trim() ? !collapsed.includes(title) : openTopic === title
          return (
            <div key={title} className="sp-help-item border-b border-[var(--border-faint)] py-2">
              <button
                type="button"
                className="sp-chevron-toggle w-full justify-between text-left"
                aria-expanded={open}
                onClick={() => {
                  if (!query.trim()) setOpenTopic(open ? null : title)
                  else setCollapsed(open ? [...collapsed, title] : collapsed.filter(t => t !== title))
                }}
              >
                <span>{title}</span>
                <IconChevronDown size={14} className="shrink-0" />
              </button>
              {open && <p className="mt-2 text-sm">{body}</p>}
            </div>
          )
        })}
        {!hits.length && <p role="status">No matching guide. Try “brief”, “WAV” or “key”.</p>}
      </dialog>
    </>
  )
}
