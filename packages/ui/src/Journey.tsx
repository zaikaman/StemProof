import { useRef, useState } from 'react'
import {
  IconChevronDown,
  IconFolder,
  IconShieldCheck,
  IconSliders,
  IconX,
} from './Icons'
import type { NavGroup } from './AppShell'

const symbols = {
  home: 'M3 10 12 3l9 7v11h-7v-7h-4v7H3Z',
  edit: 'M3 9v6m4-10v14m5-17v20m5-17v14m4-10v6',
  team: 'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2a8 5 0 0 1 16 0v2m-1-17a4 4 0 0 1 0 8m2 3q3 1 3 6',
  reviewer: 'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-2a8 5 0 0 1 11-4.6m1 3.6 3 3 5-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  record:
    'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-7 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 12a7 7 0 0 1 7-7m7 7a7 7 0 0 1-7 7',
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
export const teamLinks = {
  inbox: '#team',
  projects: '#team/projects',
  people: '#team/people',
  keys: '#team/keys',
  account: '#team/account',
} as const

export function teamSection(hash: string) {
  return (Object.keys(teamLinks) as (keyof typeof teamLinks)[]).find((key) => teamLinks[key] === hash)
}

export function navigation(active: string, _connected = false, pending = 0): NavGroup[] {
  const destination = ['workspace', 'editor', 'new', 'templates', 'templates/musician', 'templates/client'].includes(active) ? 'projects'
    : ['contributor','invited'].includes(active) ? 'team'
    : active === 'reviewer' || active === 'settings/keys' ? 'settings'
    : active === 'examples' ? 'app' : active
  const item = (id: string, label: string, icon: React.ReactNode) => ({
    id,
    label,
    icon,
    href: '#' + id,
    active: id === destination,
  })
  return [
    {
      title: 'Studio',
      items: [
        item('app', 'Home', <SymbolIcon name="home" />),
        item('projects', 'Projects', <IconFolder />),
        { ...item('team', 'Inbox', <SymbolIcon name="team" />), badge: pending ? String(pending) : undefined },
        item('verify', 'Verify', <IconShieldCheck />),
        item('settings', 'Settings', <IconSliders />),
      ],
    },
  ]
}

const topics = [
  [
    'Resume a project',
    'On this device, open Projects and choose Resume or Manage requests. For a hosted version, open the original team workspace, choose New project and use Open latest version with your transfer key. Wait for a synced version number before changing devices.',
  ],
  [
    'Resolve conflicting edits',
    'Keep a separate copy before reopening newer work. For a hosted conflict, confirm the encrypted backup finished downloading before replacing local changes. Recover a local conflict backup with the same transfer key. Copies need new campaign details and approvals.',
  ],
  [
    'Continue an invitation',
    'Sign in with the invited Google account and open Inbox. Email invitations also arrive by email. Private links appear in Inbox without an email. Accept to join or decline to dismiss the invitation. Restart interrupted enrollment. If you already downloaded a signing key, choose Use existing and unlock that file with its passphrase.',
  ],
  [
    'Verify a delivery',
    'Start with the private WAV. For a listening copy, add its matching .stpf backup. Ask your client for the campaign brief and your independent reviewer for the team setup file (.spteam). Never use the recording itself to decide what to trust.',
  ],
  [
    'Understand the results',
    'Pass means the supplied evidence matches the selected checks. Fail means something contradicts the evidence or is invalid. Unknown means a check remains unresolved. Expand the affected check before making a decision. A pass cannot establish copyright ownership.',
  ],
  [
    'Prepare a campaign brief',
    'Confirm the campaign and recipient IDs with your client separately. Enter the exact intended use time in UTC. The start of a license window may differ from the release time.',
  ],
  [
    'Set up a workspace',
    'Choose a reviewer both sides trust. A studio administrator or client representative can do this if independent of the transaction. StemProof doesn’t assign one. In Projects, invite them during contributor setup. In Settings, the reviewer opens Independent reviewer to check each person and send the team file directly to the producer and client. Solo producers can keep arranging locally while they find a reviewer.',
  ],
  [
    'Prepare recordings',
    'Export drums, bass and keys as three different mono WAVs, 48 kHz, 16-bit PCM, up to 30 seconds each. Keep the originals. Send each musician their matching request and confirm the recording fingerprint.',
  ],
  [
    'Review a request',
    'Open the request and your original recording. A quote proposes terms. Final consent signs the complete offer. Check the destination, deadline, price and each permission again. Return the signed response privately.',
  ],
  [
    'Protect signing keys',
    'Create the key for your role. Reopen the downloaded encrypted file before signing. Keep a second secure copy and store the passphrase separately. Share only the public fingerprint. A lost secret cannot be recovered from a wallet or team invitation.',
  ],
  [
    'Recover an order',
    'Open Orders and check the original transaction. If the browser was reset, import your private recovery journal. A confirmed payment may still need evidence. Keep its transaction reference and wait for verification before delivery. Never pay again to resolve a missing reply.',
  ],
  [
    'Edit a mix',
    'Verify the original and check edit permissions. Select six seconds and listen before signing with the authorized editor key. The recut keeps the original purchase. Keep the original WAV as well.',
  ],
  [
    'Share files safely',
    'Listening WAVs contain the mix alone. Private WAVs and evidence backups can expose individual recordings and agreements. Only share them with the approved recipient. PDFs can include private terms. JSON omits agreement text.',
  ],
  [
    'Keyboard controls',
    'Use Tab and Shift + Tab to move between controls. Press Enter to activate a link, Space to toggle a button, and arrow keys to adjust sliders. Escape closes this guide.',
  ],
]
export function Help() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, set] = useState('')
  const [openTopic, setOpenTopic] = useState<string | null>(null)
  const hits = topics.filter((t) => t.join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  return (
    <>
      <button
        className="fc-btn fc-btn-secondary"
        onClick={() => {
          set('')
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
          onChange={(e) => set(e.target.value)}
        />
        {hits.map(([title, body]) => {
          const open = openTopic === title || query.trim().length > 0
          return (
            <div key={title} className="sp-help-item border-b border-[var(--border-faint)] py-2">
              <button
                type="button"
                className="sp-chevron-toggle w-full justify-between text-left"
                aria-expanded={open}
                onClick={() => setOpenTopic(open ? null : (title ?? null))}
              >
                <span>{title}</span>
                <IconChevronDown size={14} className={open ? 'rotate-180 shrink-0' : 'shrink-0'} />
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
