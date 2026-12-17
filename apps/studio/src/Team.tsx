import { useAccount, type Invitation } from './AccountBoundary'
import {
  changes,
  Dialog,
  IconInfo,
  IconPlus,
  IconKey,
  IconUser,
  IconFolder,
  IconArrowRight,
  SleevePrint,
  IconX,
  reviewDelivery,
  type Change,
  projectScope,
  StudioHeading,
  teamLinks,
  teamSection,
  SymbolIcon,
} from '@stemproof/ui'
import { ContributorPayment } from './orders/PaymentStatus'
import { readUpdate } from './orders/paymentUpdate'
import { principal } from './orders/db'
import { LinkRow } from './Room'
import { Collaboration } from './Sharing'
import { isWebOrigin, joinHash, loginPath, rememberDestination } from './webOrigin'
import { useContext, useEffect, useState, useRef } from 'react'
import { useSyncExternalStore } from 'react'
import { rememberTransfer, forgetTransfer, rememberedTransfer, watchTransfer } from './transferMemory'
import { generate, identify, seal, unseal, checksum, vault, transferKey } from './sealed'
import { addresses, type Share, type ParcelKind } from './shareContext'

type Space = { projectTitle?: string; id: string; name: string; role: string; project: string | null }
type User = {
  id: string
  email: string
  guest: boolean
  notifications: boolean
  spaces: Space[]
  profile: { displayName: string; setup: string }
}
const membership = (s: Space) => s.id + (s.project ? '/' + s.project : '')
type Member = {
  setup: string
  part: string | null
  id: string
  email: string
  role: string
  public_key: string | null
  project: string | null
}
type Project = { id: string; title: string; version: number }
export type Parcel = {
  edition: string | null
  parent_edition: string | null
  opened: string | null
  part: string | null
  digest: string | null
  id: string
  project: string
  recipient: string
  sender: string
  expires: string
  kind: ParcelKind
}
export type Overview = {
  deliveries: (Pick<
    Parcel,
    'id' | 'edition' | 'parent_edition' | 'recipient' | 'kind' | 'project' | 'expires'
  > & {
    revoked: boolean
    reads: number
    last_read: string | null
    requests: { request: Change; at: string }[]
  })[]
  notices: { project: string; edition?: string; id: string; kind: string; part: string | null; opened: string | null }[]
  projects: Project[]
  members: Member[]
  activity: { action: string; email: string; at: string }[]
  parcels: Parcel[]
  invitations: { id: string; expires: string; email: string; role: string; part: string | null; project: string | null; status: string }[]
}
const base = '/api/v1/'
export async function api<T = unknown>(path: string, body?: unknown, bytes = false): Promise<T> {
  const scoped = path.replace(
    /^spaces\/([a-f0-9-]{36})\/([a-f0-9-]{36})\/(.+)$/,
    (_, space, project, op) =>
      'spaces/' + space + '/' + op + (op.includes('?') ? '&' : '?') + 'scope=' + project,
  )
  const res = await fetch(base + scoped, {
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'X-StemProof-Account': principal || 'anonymous' },
    ...(body === undefined
      ? {}
      : {
          method: 'POST',
          headers: {
            'X-StemProof-Account': principal || 'anonymous',
            'Content-Type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json',
          },
          body: body instanceof Uint8Array ? body.slice() : JSON.stringify(body),
        }),
  })
  if (res.status === 412) {
    location.reload()
    throw Error('Account changed. Reopening Team.')
  }
  if (!res.ok)
    throw Object.assign(
      Error(
        (await res.json().catch(() => null))?.error ||
          'Workspace unavailable. Your local files are still accessible.',
      ),
      { status: res.status },
    )
  if (bytes) return (await res.arrayBuffer()) as T
  if (!res.headers.get('Content-Type')?.includes('application/json'))
    throw Error('This installation has no connected workspace service.')
  return (await res.json()) as T
}
function save(name: string, value: BlobPart) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([value], { type: 'application/octet-stream' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
function useTeam() {
  const account = useAccount()
  const available = useContext(Collaboration)
  const [login, enable] = useState(false)
  const [user, set] = useState<User>()
  const [id, select] = useState('')
  const [info, show] = useState<Overview>()
  const [busy, wait] = useState(false)
  const [message, tell] = useState('')
  const [error, fail] = useState('')
  const space = user?.spaces.find((s) => membership(s) === id)
  const path = 'spaces/' + id + '/'
  async function refresh(next = id) {
    const data = await api<User>('me')
    const selected =
      data.spaces.find((s) => membership(s) === next) ??
      data.spaces.find(
        (s) => s.id === projectScope()?.space && (!s.project || s.project === projectScope()?.project),
      ) ??
      data.spaces.find(s => !s.project && s.id === new URLSearchParams(location.search).get('space')) ??
      data.spaces[0]
    set(data)
    select(selected ? membership(selected) : '')
    show(undefined)
    if (selected) show(await api<Overview>('spaces/' + membership(selected) + '/overview'))
  }
  useEffect(() => {
    if (!id || busy || !user) return
    let active = true
    const timer = setInterval(async () => {
      try {
        const data = await api<Overview>(path + 'overview')
        if (active) show(data)
      } catch (e) {
        if (active && e instanceof Error && 'status' in e && [401, 403].includes(Number(e.status)))
          show(undefined)
      }
    }, 10000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [id, busy, user])
  async function run(fn: () => Promise<void>) {
    wait(true)
    tell('')
    fail('')
    try {
      await fn()
    } catch (e) {
      if (e instanceof Error && 'status' in e && e.status === 401) {
        set(undefined)
        show(undefined)
        enable(true)
        return
      }
      fail(e instanceof Error ? e.message : 'Workspace unavailable.')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (available) void run(() => refresh())
  }, [available])
  const controls = user && (
    <div className="team-account-controls">
      {!!user.spaces.length && (
        <select
          aria-label="Workspace"
          disabled={busy}
          className="sp-select team-workspace-select"
          value={id}
          onChange={(e) => {
            const next = e.target.value
            if (teamSection(location.hash)) {
              const [space, project] = next.split('/')
              const query = new URLSearchParams({ space: space! })
              if (project) query.set('project', project)
              history.replaceState(null, '', '?' + query + location.hash)
            }
            void run(() => refresh(next))
          }}
        >
          {user.spaces.map((s) => (
            <option key={membership(s)} value={membership(s)}>
              {s.name} · {s.role}
              {s.project ? ' · ' + (s.projectTitle || s.project.slice(0, 8)) : ''}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="fc-btn fc-btn-secondary fc-btn-sm"
        disabled={busy}
        onClick={() => void run(async () => { await Promise.all([refresh(), account.refresh()]) })}
      >
        Refresh
      </button>
    </div>
  )
  const feedback = (
    <>
      {error && <p role="alert" className="sp-alert sp-alert-fail">{error}</p>}
      <p role="status" className="team-status">{busy ? 'Working…' : message}</p>
    </>
  )
  return {
    space,
    info,
    user,
    feedback,
    run,
    tell,
    path,
    refresh,
    busy,
    controls,
    header: (
      <>
        {!isWebOrigin() ? (
          <p className="room-note">
            Open the web installation to use shared workspaces. Local projects work without an account.
          </p>
        ) : (
          login &&
          !user &&
          !busy && (
            <div className="team-signin">
              <a
                className="fc-btn fc-btn-primary"
                onClick={rememberDestination}
                href={base + loginPath()}
              >
                Sign in with email
              </a>
              <p className="room-note">
                Use the address that received the invitation. Sign out to return to signed-out drafts on this browser. Keep your signing and transfer key backups separate.
              </p>
            </div>
          )
        )}
        {user && (
          <div className="team-account-strip">
            <div className="team-account-id">
              <span className="team-account-email">{user.email}</span>
              <span className="sp-badge sp-badge-neutral">
                {space?.role ?? 'Personal account'}
              </span>
            </div>
            {controls}
          </div>
        )}
        {feedback}
      </>
    ),
  }
}

function useProjectCreation({ busy, path, run, refresh, tell }: ReturnType<typeof useTeam>) {
  const [creatingIn, setCreatingIn] = useState<string>()
  const creating = creatingIn === path
  const add = useRef<HTMLButtonElement>(null)
  function closeForm() {
    setCreatingIn(undefined)
    requestAnimationFrame(() => add.current?.focus())
  }
  return {
    creating,
    toggle: (
      <button
        ref={add}
        type="button"
        className="fc-btn fc-btn-secondary fc-btn-sm"
        aria-expanded={creating}
        disabled={busy}
        onClick={() => setCreatingIn(creating ? undefined : path)}
      >
        <IconPlus size={14} /> New shared project
      </button>
    ),
    form: creating && (
      <form
        key={path}
        className="team-create"
        onSubmit={(event) => {
          event.preventDefault()
          const name = String(new FormData(event.currentTarget).get('name')).trim()
          if (!name || busy) return
          void run(async () => {
            await api(path + 'project', { id: crypto.randomUUID(), name, version: 0 })
            setCreatingIn(undefined)
            await refresh()
            requestAnimationFrame(() => add.current?.focus())
            tell('Shared project created.')
          })
        }}
      >
        <label className="sp-field">
          Project code
          <span className="sp-field-hint">Members see this title. Use a code for sensitive work.</span>
          <input
            className="sp-input"
            name="name"
            aria-label="Project code"
            autoFocus
            required
            pattern=".*\S.*"
            maxLength={100}
          />
        </label>
        <button type="submit" className="fc-btn fc-btn-primary" disabled={busy}>
          Create shared project
        </button>
        <button type="button" className="fc-btn fc-btn-ghost" disabled={busy} onClick={closeForm}>
          Cancel
        </button>
      </form>
    ),
  }
}

export function SharedProjects({ connect }: { connect?: (space: string, project: string) => void }) {
  const team = useTeam()
  const { space, info, user, controls, header, busy, feedback } = team
  const producer = space && ['owner', 'producer', 'admin'].includes(space.role)
  const creation = useProjectCreation(team)
  return (
    <section className="shared-projects team-workspace" aria-labelledby="shared-projects-title">
      <div className="project-toolbar">
        <h2 id="shared-projects-title">Shared projects</h2>
        <div className="project-tools">
          {controls}
          {producer && creation.toggle}
        </div>
      </div>
      {user ? feedback : header}
      {space && producer && (
        <>
          {creation.form}
          {info && !info.projects.length && !creation.creating && (
            <div className="studio-empty">
              <SymbolIcon name="team" />
              <strong>No shared projects yet</strong>
              <p>Create a shared project to invite people and exchange encrypted files.</p>
            </div>
          )}
          {info?.projects.map((project) => (
            <div className="room-list team-row" key={project.id}>
              <div className="team-row-main project-title">
                <SleevePrint id={project.id} />
                <strong><bdi>{project.title}</bdi></strong>
              </div>
              <div className="team-row-actions">
                <a
                  className="fc-btn fc-btn-ghost fc-btn-sm"
                  href={'?space=' + space.id + '&project=' + project.id + teamLinks.people}
                >
                  Manage team
                </a>
                {connect ? (
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy}
                    onClick={() => connect(space.id, project.id)}
                  >
                    Use for this mix
                  </button>
                ) : (
                  <a
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    href={'?space=' + space.id + '&project=' + project.id + '#workspace'}
                  >
                    Open project <IconArrowRight size={14} />
                  </a>
                )}
              </div>
            </div>
          ))}
        </>
      )}
      {!busy && user && !producer && (
        <a href="#team" className="sp-link-btn">Open Inbox to manage access</a>
      )}
    </section>
  )
}

export function TeamSummary() {
  const pending = useAccount().invitations.length
  const { info, user, space, busy } = useTeam()
  const unread =
    info?.parcels
      .filter((p) => !p.opened && p.recipient === user?.id)
      .sort((a, b) => Date.parse(a.expires) - Date.parse(b.expires)) ?? []
  const first = unread[0]
  const count = unread.length + (info?.notices.filter((n) => !n.opened).length ?? 0)
  return (
    <a className="home-inbox" href="#team">
      <InboxIcon />
      {busy ? 'Checking requests…' : space && info ? <bdi>{space.name} inbox</bdi> : 'Team inbox'}
      {pending > 0 && <span className="inbox-count">{pending} pending {pending === 1 ? 'invitation' : 'invitations'}</span>}
      {count > 0 && <span className="inbox-count">{count} unread</span>}
      {first && (
        <span>
          {[first.part, first.kind].filter(Boolean).join(' ')} expires {new Date(first.expires).toLocaleString()}
        </span>
      )}
      <IconArrowRight size={14} />
    </a>
  )
}

function InboxIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13 7 4h10l4 9v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
      <path d="M3 13h5l1.5 3h5l1.5-3h5" />
    </svg>
  )
}

export function HostedInvite({ email, part }: { email: string; part: string }) {
  const [open, setOpen] = useState(false)
  return open ? (
    <GuestForm part={part} email={email} />
  ) : (
    <button type="button" className="sp-link-btn" onClick={() => setOpen(true)}>
      Invite through Team
    </button>
  )
}
function GuestForm({ email, part }: { email: string; part: string }) {
  const { header, space, info, path, run, busy, tell, refresh } = useTeam()
  return (
    <div className="w-full">
      {header}
      {space &&
        (['owner', 'admin', 'producer'].includes(space.role) ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const project = new FormData(e.currentTarget).get('project')
              const prior = info?.invitations.find(i => i.email === email.toLowerCase())
              if (prior &&
                  !confirm('Replace the pending invitation for ' + email + '? The old link will stop working.')) return
              void run(async () => {
                await api(path + 'invite', { email, project, access: 'musician', part, verified: true, replaces: prior?.id ?? null })
                await refresh()
                tell(
                  'Invitation queued for ' +
                    email +
                    '. They can also accept in Inbox. Share the request after confirming their transfer key.',
                )
              })
            }}
          >
            <label className="sp-field">
              Invite {email} to play {part} in one project
              <select className="sp-select" name="project" required defaultValue="">
                <option value="">Choose a Team project</option>
                {info?.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy} className="fc-btn fc-btn-secondary mt-2">
              Email project invitation
            </button>
          </form>
        ) : (
          <p>Ask a workspace administrator to invite this guest.</p>
        ))}
      <a href={teamLinks.projects} className="sp-link-btn">
        Manage Team projects
      </a>
    </div>
  )
}
export function Send({ file }: { file: Share }) {
  const { header, busy, info, user, path, run, tell, space } = useTeam()
  const [project, choose] = useState(file.reply?.project ?? projectScope()?.project ?? '')
  return (
    <>
      {header}
      {file.recipientId && (
        <p>
          Confirm the approved recipient ID independently.{' '}
          <code className="break-all">{file.recipientId}</code>
        </p>
      )}
      {info && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            void run(async () => {
              if (
                file.reply &&
                (project !== file.reply.project ||
                  info.projects.every((p) => p.id !== project) ||
                  form.get('person') !== file.reply.sender)
              )
                throw Error('Reply in the original project to the producer who sent this request.')
              if (file.recipientId && form.get('recipientId') !== file.recipientId)
                throw Error('Recipient ID does not match the authorized delivery.')
              const member = info.members.find(
                (m) => m.id === form.get('person') && (!m.project || m.project === project),
              )
              if (!member?.public_key) throw Error('Choose a recipient with an encryption key.')
              const key = await checksum(new TextEncoder().encode(member.public_key))
              const bytes = file.read()
              const encrypted = await seal(bytes, member.public_key, String(form.get('fingerprint')))
              const query = new URLSearchParams({
                project,
                kind: file.kind,
                recipient: member.id,
                key,
                id: crypto.randomUUID(),
                digest: await checksum(encrypted),
                ...(file.edition ? { edition: file.edition, hours: String(form.get('hours')) } : {}),
                ...(file.parent ? { parent: file.parent } : {}),
                ...(file.part ? { part: file.part } : {}),
              })
              const send = () => api(path + 'share?' + query, encrypted)
              await send().catch(async (e) => {
                if (!(e instanceof TypeError || e.status === 503)) throw e
                await new Promise((resolve) => setTimeout(resolve, 1200))
                return send()
              })
              tell(
                file.edition
                  ? 'Shared with ' +
                      member.email +
                      ' for ' +
                      form.get('hours') +
                      ' hours. See delivery history in Team.'
                  : 'Encrypted file shared for seven days. Revoke access in Team.',
              )
            })
          }}
        >
          <label className="sp-field">
            Project
            <select
              aria-label="Project"
              required
              className="sp-select"
              value={project}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose a project</option>
              {info.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <label className="sp-field">
            Recipient
            <select className="sp-select" name="person" required>
              <option value="">Choose a verified recipient</option>
              {info.members
                .filter(
                  (m) =>
                    m.id !== user?.id &&
                    (!file.reply || m.id === file.reply.sender) &&
                    (!m.part || m.part === file.part) &&
                    m.public_key &&
                    (!m.project || m.project === project) &&
                    (file.kind === 'brief'
                      ? space?.role === 'reviewer' && ['owner','admin','producer','editor'].includes(m.role)
                      : ['quote', 'consent'].includes(file.kind)
                      ? ['owner', 'admin', 'producer'].includes(m.role)
                      : ['offer', 'request', 'payment', 'preview'].includes(file.kind)
                        ? m.role === 'musician'
                        : ['private', 'backup', 'listening'].includes(file.kind)
                          ? ['editor', 'reviewer', 'client'].includes(m.role)
                          : true),
                )
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.email} · {m.role} {m.part} · Next step {m.setup}
                  </option>
                ))}
            </select>
          </label>
          {file.edition && (
            <>
              <p className="room-note">
                {file.size?.toLocaleString()} bytes ·{' '}
                {file.kind === 'listening'
                  ? 'Stereo audio only'
                  : 'Includes all recordings, agreements and payment evidence'}
              </p>
              <label className="sp-field">
                Hosted access
                <select className="sp-select" name="hours" defaultValue="24">
                  <option value="1">One hour</option>
                  <option value="24">One day</option>
                  <option value="72">Three days</option>
                  <option value="168">Seven days</option>
                </select>
              </label>
              <p className="sp-field-hint">Expiry and revocation cannot recall downloaded copies.</p>
            </>
          )}
          {file.recipientId && (
            <label className="sp-field">
              Recipient ID confirmed by the client
              <input
                name="recipientId"
                required
                pattern="[0-9a-f]{64}"
                className="sp-input"
                autoComplete="off"
              />
            </label>
          )}
          <label className="sp-field">
            Recipient fingerprint from a separate channel
            <input required name="fingerprint" className="sp-input" autoComplete="off" />
          </label>
          <button disabled={busy} className="fc-btn fc-btn-primary">
            Encrypt and share
          </button>
        </form>
      )}
    </>
  )
}

function Action({
  label,
  children,
  submit,
  className = 'room-list',
  primary = false,
}: {
  label: string
  children?: React.ReactNode
  submit: (data: FormData) => void
  className?: string
  primary?: boolean
}) {
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault()
        submit(new FormData(e.currentTarget))
      }}
    >
      {children}
      <button className={'fc-btn ' + (primary ? 'fc-btn-primary' : 'fc-btn-secondary') + ' fc-btn-sm'}>
        {label}
      </button>
    </form>
  )
}
type TeamTab = keyof typeof teamLinks

const sectionIcons = {
  inbox: <InboxIcon />,
  projects: <IconFolder />,
  people: <SymbolIcon name="team" />,
  keys: <IconKey />,
  account: <IconUser />,
}

function LocalTeamTasks() {
  return (
    <>
      <LinkRow
        title="Prepare requests"
        href="#projects"
        detail="Open a project and download one request per musician."
        icon={<SymbolIcon name="record" />}
      />
      <LinkRow
        title="Respond to a producer"
        href="#contributor"
        detail="Review your recording and terms before signing."
        icon={<SymbolIcon name="team" />}
      />
      <LinkRow
        title="Prepare a client brief"
        href="#brief"
        detail="Confirm the intended campaign, recipient and date."
        icon={<SymbolIcon name="edit" />}
      />
    </>
  )
}

function openMembership(result: { space: string; project: string | null; role: string }) {
  const query = new URLSearchParams({ space: result.space })
  if (result.project) query.set('project', result.project)
  const hash = !result.project ? '#team' : result.role === 'musician' ? '#invited'
    : result.role === 'client' ? '#brief' : '#verify'
  location.assign('?' + query + hash)
}

function invitationTask(invite: Invitation) {
  const title = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
  const task = invite.part ? title(invite.part) : invite.role === 'client' ? 'Campaign confirmation'
    : invite.project ? 'Project verification' : 'Workspace access'
  return title(invite.role) + ' · ' + task
}

function PendingInvitations() {
  const account = useAccount()
  const { invitations, invitationState } = account
  const [working, setWorking] = useState('')
  const [status, announce] = useState('')
  const [error, fail] = useState('')
  async function respond(invite: Invitation, decision: 'accept' | 'decline') {
    if (working) return
    if (decision === 'decline' && !confirm('Decline the invitation to ' + (invite.project || invite.workspace) + '?')) return
    setWorking(invite.id)
    fail('')
    announce('Submitting your response…')
    try {
      const result = await api<{ space: string; project: string | null; role: string }>(
        'invitations/' + invite.id + '/respond', { decision },
      )
      account.removeInvitation(invite.id)
      if (decision === 'decline') {
        announce('Invitation declined.')
        await account.refreshInvitations()
      } else {
        announce('Invitation accepted. Opening ' + (invite.project || invite.workspace) + '…')
        await account.refresh()
        openMembership(result)
      }
    } catch (e) {
      announce('')
      const unavailable = e instanceof Error && 'status' in e && e.status === 410
      if (unavailable) account.removeInvitation(invite.id)
      fail(unavailable
        ? 'This invitation is no longer available.' : 'Could not confirm your response. Refresh and try again.')
      await account.refreshInvitations()
    } finally {
      setWorking('')
    }
  }
  return (
    <section className="team-panel team-invitations" aria-labelledby="pending-title">
      <div className="sp-section-nav team-panel-head">
        <h2 id="pending-title">Pending invitations</h2>
        {invitations.length > 0 && <span className="inbox-count">{invitations.length}</span>}
      </div>
      <div role="status" aria-live="polite">
        {status || (invitationState === 'loading' ? 'Checking invitations…'
          : invitationState === 'ready' && !invitations.length ? 'No pending invitations.' : '')}
      </div>
      {error && <p role="alert" className="sp-alert sp-alert-fail">{error}</p>}
      {invitationState === 'error' && (
        <p role="alert">Couldn’t refresh invitations.{' '}
          <button className="sp-link-btn" onClick={() => void account.refreshInvitations()}>Retry</button>
        </p>
      )}
      <div className="team-card">
        {invitations.map(invite => (
          <div key={invite.id} className="room-list team-row" aria-busy={working === invite.id}>
            <div className="team-row-main">
              <strong className="team-row-heading"><bdi>{invite.project || invite.workspace}</bdi></strong>
              {invite.project && <bdi>{invite.workspace}</bdi>}
              <span>{invitationTask(invite)}</span>
              <span className="sp-field-hint">Invited by <bdi>{invite.inviter}</bdi> · Expires{' '}
                <time dateTime={invite.expires}>{new Date(invite.expires).toLocaleString()}</time>
              </span>
            </div>
            <div className="team-row-actions">
              <button disabled={!!working} className="fc-btn fc-btn-primary fc-btn-sm"
                onClick={() => void respond(invite, 'accept')}>Accept invitation</button>
              <button disabled={!!working} className="fc-btn fc-btn-ghost fc-btn-sm"
                onClick={() => void respond(invite, 'decline')}>Decline</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export default function Team({ onReview }: { onReview: (file: File) => void }) {
  const account = useAccount()
  const team = useTeam()
  const { header, controls, feedback, space, path, busy, run, tell, user, info, refresh } = team
  const creation = useProjectCreation(team)
  const [fingerprint, display] = useState('')
  const [fragment, setFragment] = useState(location.hash)
  useEffect(() => {
    if (location.search !== '?resume=join' || location.hash !== '#team') return
    let hash = '#team'
    try {
      const saved = JSON.parse(sessionStorage.getItem('sp-join') ?? 'null')
      sessionStorage.removeItem('sp-join')
      if (saved?.until > Date.now()) {
        if (joinHash.test(saved.hash)) hash = saved.hash
        else if (saved.search) {
          const scope = projectScope(saved.search)
          if (scope) {
            location.replace('/?' + new URLSearchParams({ ...scope }) + '#team')
            return
          }
        }
      }
    } catch {
      /* Only a validated local fragment can be restored. */
    }
    history.replaceState(null, '', '/' + hash)
    setFragment(hash)
    if (hash === '#team') tell('Reopen your invitation to continue.')
  }, [])
  const token = fragment.match(/^#join\/([a-f0-9]{64})$/)?.[1]
  const [preview, setPreview] = useState<{ token: string; id: string | null }>()
  useEffect(() => {
    if (!token || !user || user.guest) return
    let active = true
    void api<{ id: string | null }>('invitation-preview', { token })
      .then(({ id }) => { if (active) setPreview({ token, id }) })
      .catch(() => { if (active) setPreview({ token, id: null }) })
    return () => { active = false }
  }, [token, user?.id])
  const linked = preview && preview.token === token
    ? account.invitations.find(invite => invite.id === preview.id)
    : undefined
  const admin = space && ['admin', 'owner'].includes(space.role)
  const producer = admin || space?.role === 'producer'
  const change = (route: string, body: unknown) =>
    void run(async () => {
      await api(path + route, body)
      await refresh()
    })
  const [linkOnly, setLinkOnly] = useState(false)
  const [inviteLink, setInviteLink] = useState<{ url: string; email: string; space: string }>()
  const [inviteRole, setInviteRole] = useState('musician')
  const targetProject = info?.projects.find(p => p.id === projectScope()?.project)?.id
  const [guest, setGuest] = useState(!!projectScope())
  const [opened, displayItem] = useState<{
    id: string
    url?: string
    payment?: ReturnType<typeof readUpdate>
  }>()
  useEffect(
    () => () => {
      if (opened?.url) URL.revokeObjectURL(opened.url)
    },
    [opened],
  )
  const [filter, filterBy] = useState('all')
  const inboxFilter = useRef<HTMLSelectElement>(null)
  const [checkingService, checkService] = useState(false)
  useEffect(() => {
    const done = () => checkService(false)
    window.addEventListener('workspace-checked', done)
    return () => window.removeEventListener('workspace-checked', done)
  }, [])
  const [showSignInHelp, setShowSignInHelp] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showDeliveries, setShowDeliveries] = useState(false)
  const [tab, setTab] = useState<TeamTab>(() => teamSection(location.hash) ?? 'inbox')
  useEffect(() => {
    function syncTab() {
      setFragment(location.hash)
      setTab(teamSection(location.hash) ?? 'inbox')
    }
    window.addEventListener('hashchange', syncTab)
    return () => window.removeEventListener('hashchange', syncTab)
  }, [])
  useEffect(() => {
    if (user && !user.spaces.length && account.invitations.length && !token && tab !== 'account' && tab !== 'inbox') {
      location.replace(teamLinks.inbox)
    }
  }, [user, account.invitations.length, token, tab])
  const [renaming, setRenaming] = useState<string>()
  async function backup(data: FormData) {
    return (await transferKey(data, principal)).backup
  }
  const available = useContext(Collaboration)
  if (!available)
    return (
      <>
        <StudioHeading title="Collaborate with local files" artwork="team">
          <p>
            Team sign-in and sharing are unavailable. Exchange files privately or retry when you’re connected.
          </p>
        </StudioHeading>
        <section className="local-team">
          <LocalTeamTasks />
          {isWebOrigin() && (
            <div className="mt-4 flex gap-3 flex-wrap">
              <button className="fc-btn fc-btn-primary fc-btn-sm" disabled={checkingService}
                onClick={() => {
                  checkService(true)
                  window.dispatchEvent(new Event('retry-workspace'))
                }}>{checkingService ? 'Checking connection…' : 'Retry connection'}</button>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => setShowSignInHelp(true)}
              >
                <IconInfo size={14} />
                <span>How to enable Team sign-in on this host</span>
              </button>
              <Dialog.Root open={showSignInHelp} onOpenChange={setShowSignInHelp}>
                <Dialog.Portal>
                  <Dialog.Overlay className="scrim" />
                  <Dialog.Content className="inspector" aria-label="How to enable Team sign-in on this host">
                    <div className="sp-modal-head">
                      <div>
                        <Dialog.Title>How to enable Team sign-in on this host</Dialog.Title>
                        <Dialog.Description>Local workspace service instructions.</Dialog.Description>
                      </div>
                      <Dialog.Close asChild>
                        <button
                          type="button"
                          className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                          aria-label="Close"
                        >
                          <IconX size={15} />
                        </button>
                      </Dialog.Close>
                    </div>
                    <p className="room-note mt-3">
                      This browser origin could not reach a compatible workspace backend at{' '}
                      <code className="sp-mono">/api/v1/capabilities</code>. To enable OIDC email sign-in and
                      encrypted team sharing locally, configure <code className="sp-mono">.env</code> and run{' '}
                      <code className="sp-mono">pnpm --filter @stemproof/workspace-service start</code> on
                      port 8788, or open the deployed HTTPS site.
                    </p>
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            </div>
          )}
        </section>
      </>
    )
  const unreadCount =
    user && info
      ? info.parcels.filter((p) => !p.opened && p.recipient === user.id).length +
        info.notices.filter((n) => !n.opened).length
      : 0
  const tabs: { id: TeamTab; label: string }[] = info
    ? [
        { id: 'inbox', label: 'Inbox' },
        { id: 'projects', label: 'Projects' },
        { id: 'people', label: 'People' },
        { id: 'keys', label: 'Keys & transfers' },
        { id: 'account', label: 'Account' },
      ]
    : user
      ? user.guest ? [{ id: 'account', label: 'Account' }]
        : [{ id: 'inbox', label: 'Inbox' }, { id: 'account', label: 'Account' }]
      : []
  const activeTab: TeamTab = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? 'account')
  const notices = info
    ? info.notices.filter(
        (n) => filter === 'all' || filter === n.kind || (filter === 'unread' && !n.opened),
      )
    : []
  const parcels = info
    ? info.parcels.filter((p) =>
        filter === 'all'
          ? true
          : filter === 'sent'
            ? p.sender === user?.id
            : p.recipient === user?.id && (filter === 'unread' ? !p.opened : filter === p.kind),
      )
    : []
  return (
    <>
      <StudioHeading title="Team workspace" artwork={user ? undefined : 'team'} actions={user && <div className="team-workspace">{controls}</div>}>
        {user ? (
          <div className="team-workspace team-context">
            <details className="team-privacy">
              <summary><IconInfo size={15} /> What’s shared?</summary>
              <p>
                The service can see workspace names, project titles and membership. Use project codes for
                sensitive work. Files are encrypted on your device. Signing keys stay separate.
              </p>
            </details>
          </div>
        ) : (
          <>
            <p>Sign in to open invitations, share encrypted files and manage your team.</p>
            <div className="team-account">{header}</div>
          </>
        )}
        {user && !showProfile && feedback}
      </StudioHeading>
      <section className="team-workspace team-body">
        {token && isWebOrigin() && (
          <div className="sp-card team-token">
            <div className="team-row-main">
              <strong>{linked?.project || linked?.workspace || 'Invitation to a workspace'}</strong>
              {linked && <p>{linked.workspace} · {invitationTask(linked)} · Invited by {linked.inviter} · Expires {new Date(linked.expires).toLocaleString()}</p>}
              {user && !user.guest && <a href="#team" className="sp-link-btn" onClick={() => setTab('inbox')}>Review project, role and inviter in Inbox</a>}
              <p className="sp-field-hint">
                Sign in with the invited address. Legacy guest links expire after seven days and cannot
                enroll keys.
              </p>
            </div>
            <div className="team-row-actions">
              <button
                type="button"
                className="fc-btn fc-btn-primary fc-btn-sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result = await api<{ guest: boolean; space: string; project: string | null; role: string }>('accept', { token })
                    history.replaceState(null, '', '/#team')
                    if (result.guest) location.reload()
                    else openMembership(result)
                  })
                }
              >
                Accept invitation
              </button>
              {user && !user.guest && (
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost fc-btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api('accept', { token, decline: true })
                      setFragment('#team')
                      history.replaceState(null, '', '/#team')
                      await account.refreshInvitations()
                      tell('Invitation declined.')
                    })
                  }
                >
                  Decline invitation
                </button>
              )}
            </div>
          </div>
        )}
        {!user && !busy && !token && (
          <section className="local-team" aria-label="Work with local files">
            <h2 className="fc-band fc-band-tight">Work with local files</h2>
            <LocalTeamTasks />
          </section>
        )}
        {user && !user.guest && (
          <Dialog.Root open={showProfile} onOpenChange={setShowProfile}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector" aria-label="Profile and setup progress">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Profile and setup progress</Dialog.Title>
                    <Dialog.Description>Update your display name and next step.</Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      aria-label="Close"
                    >
                      <IconX size={15} />
                    </button>
                  </Dialog.Close>
                </div>
                <div className="mt-3">
                  {feedback}
                  <fieldset disabled={busy} className="fieldset-reset">
                  <Action
                    key={user.id}
                    className="team-form"
                    label="Save profile"
                    primary
                    submit={(data) =>
                      void run(async () => {
                        await api('profile', {
                          displayName: data.get('displayName'),
                          setup: data.get('setup'),
                        })
                        await refresh()
                        setShowProfile(false)
                        tell('Profile saved.')
                      })
                    }
                  >
                    <label className="sp-field">
                      Professional name
                      <input
                        className="sp-input"
                        name="displayName"
                        required
                        maxLength={100}
                        defaultValue={user.profile.displayName}
                      />
                    </label>
                    <label className="sp-field">
                      My next step
                      <select className="sp-select" name="setup" defaultValue={user.profile.setup}>
                        <option value="start">Create a key</option>
                        <option value="backup">Check backup</option>
                        <option value="wallet">Connect test wallet</option>
                        <option value="review">Review requests</option>
                      </select>
                    </label>
                  </Action>
                  </fieldset>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        )}
        {user && !(busy && space && !info) && (
          <fieldset disabled={busy} className="fieldset-reset team-fieldset">
            {tabs.length > 1 && (
              <nav className="team-toolbar" aria-label="Team sections">
                {tabs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={activeTab === item.id}
                    onClick={() => {
                      if (token) setTab(item.id)
                      else location.hash = teamLinks[item.id]
                    }}
                  >
                    {sectionIcons[item.id]}
                    {item.id === 'keys' ? (
                      <span>Keys<span className="team-tab-detail"> &amp; transfers</span></span>
                    ) : item.label}
                    {item.id === 'inbox' && unreadCount > 0 && (
                      <span className="inbox-count">{unreadCount}<span className="team-tab-detail"> unread</span></span>
                    )}
                  </button>
                ))}
              </nav>
            )}
            {activeTab === 'inbox' && (
              <div className="team-panel">
                {!user.guest && !token && <PendingInvitations />}
                {!user.guest && !token && !user.spaces.length && account.invitationState === 'ready' && !account.invitations.length && (
                  <a className="fc-btn fc-btn-secondary" href={teamLinks.account}>Create your first workspace</a>
                )}
            {info && (
              <section className="team-panel" aria-labelledby="team-inbox-title">
                <div className="sp-section-nav team-panel-head">
                  <div>
                    <h2 id="team-inbox-title">Inbox</h2>
                    <p className="sp-field-hint">Invitations and encrypted transfers for {user.email}</p>
                  </div>
                  <div className="team-head-actions">
                    <label className="team-filter">
                      <select
                        className="sp-select"
                        aria-label="Filter inbox"
                        ref={inboxFilter}
                        value={filter}
                        onChange={(e) => filterBy(e.target.value)}
                      >
                        {[
                          'all',
                          'unread',
                          'sent',
                          'declined',
                          'revision',
                          'preview',
                          'payment',
                          'request',
                          'offer',
                          'quote',
                          'consent',
                          'brief',
                          'listening',
                          'backup',
                          'private',
                          'policy',
                          'validators',
                        ].map((k) => (
                          <option key={k} value={k}>
                            {k === 'all' ? 'All messages' : k[0]!.toUpperCase() + k.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!!info.deliveries?.length && (
                      <button
                        type="button"
                        className="fc-btn fc-btn-secondary fc-btn-sm"
                        disabled={busy}
                        onClick={() => setShowDeliveries(true)}
                      >
                        Delivery history ({info.deliveries.length})
                      </button>
                    )}
                  </div>
                </div>
                {notices.length + parcels.length === 0 ? (
                  <div className="studio-empty" role="status">
                    <InboxIcon />
                    {filter === 'all' ? (
                      <>
                        <strong>No active transfers.</strong>
                        <p>Use Share on a request, response or permitted delivery to send a file.</p>
                      </>
                    ) : (
                      <>
                        <strong>No matching messages</strong>
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          onClick={() => {
                            filterBy('all')
                            inboxFilter.current?.focus()
                          }}
                        >
                          Show all messages
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="sp-card team-card p-0 overflow-hidden">
                    {notices.map((n) => (
                      <div className="room-list team-row" key={n.id}>
                        <div className="team-row-main">
                          <div className="team-row-title">
                            <strong>{n.kind === 'revision' ? 'Revision requested' : 'Invitation'} · {info.projects.find(p => p.id === n.project)?.title}</strong>
                              {n.edition && <span className="break-all">Edition {n.edition}</span>}
                            <span className="sp-badge sp-badge-neutral">{n.kind}</span>
                            {n.part && <span className="sp-badge sp-badge-neutral">{n.kind === 'revision' ? changes[n.part as Change] : n.part}</span>}
                            {!n.opened && <span className="sp-badge sp-badge-info">Unread</span>}
                          </div>
                        </div>
                        {!n.opened && (
                          <div className="team-row-actions">
                            <button
                              type="button"
                              className="fc-btn fc-btn-secondary fc-btn-sm"
                              onClick={() => change('opened', { id: n.id })}
                            >
                              Mark read
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {parcels.map((p) => {
                      const project = info.projects.find((a) => a.id === p.project)
                      const other = info.members.find(
                        (m) => m.id === (p.sender === user.id ? p.recipient : p.sender),
                      )
                      return (
                        <div key={p.id} className="room-list team-row team-parcel">
                          <div className="team-row-main">
                            <div className="team-row-title">
                              <strong>{project?.title ?? 'Project'}</strong>
                              <span className="sp-badge sp-badge-neutral">
                                {[p.part, p.kind].filter(Boolean).join(' ')}
                              </span>
                              {!p.opened && p.recipient === user.id && (
                                <span className="sp-badge sp-badge-info">Unread</span>
                              )}
                            </div>
                            <p className="sp-field-hint">
                              {`${p.sender === user.id ? 'Sent to' : 'From'} ${
                                other?.email ?? 'Former participant'
                              } · Expires ${new Date(p.expires).toLocaleString()}`}
                            </p>
                          </div>
                          {opened?.id === p.id && opened.payment && (
                            <div className="team-row-extra">
                              <ContributorPayment update={opened.payment} />
                            </div>
                          )}
                          {opened?.id === p.id && opened.url && (
                            <div className="team-row-extra team-preview">
                              <audio controls aria-label="Producer preview" src={opened.url} />
                              <p className="sp-field-hint">
                                Preview only. Match your own original WAV in Requests before signing.
                              </p>
                            </div>
                          )}
                          <div className="team-row-actions">
                            {p.recipient === user.id &&
                              ['quote', 'consent', 'brief'].includes(p.kind) && (
                                <a
                                  className="sp-link-btn"
                                  href={'?space=' + space!.id + '&project=' + p.project + '#workspace'}
                                >
                                  Open project for review
                                </a>
                              )}
                            <button
                              type="button"
                              className="sp-link-btn team-danger"
                              onClick={() => {
                                if (confirm('End access? Existing downloads will remain.'))
                                  change('revoke', { id: p.id })
                              }}
                            >
                              Revoke access
                            </button>
                          </div>
                          {p.recipient === user.id && (
                            <Action
                              className="room-list team-decrypt"
                              label={
                                ['payment', 'preview', 'request', 'offer'].includes(p.kind)
                                  ? 'Decrypt ' + p.kind
                                  : p.edition
                                    ? 'Open protected delivery'
                                    : 'Decrypt and download'
                              }
                              submit={(d) =>
                                void run(async () => {
                                  const bytes = await api<ArrayBuffer>(
                                    path + 'download?id=' + p.id + (p.edition ? '&edition=' + p.edition : ''),
                                    undefined,
                                    true,
                                  )
                                  if (p.digest && (await checksum(new Uint8Array(bytes))) !== p.digest)
                                    throw Error('Transfer changed. Ask for a new copy.')
                                  const data = await unseal(
                                    new Uint8Array(bytes),
                                    await backup(d),
                                    String(d.get('pass')),
                                  )
                                  await api(path + 'opened', { id: p.id })
                                  if (
                                    p.edition &&
                                    (p.kind === 'listening' || p.kind === 'private' || p.kind === 'backup')
                                  ) {
                                    const edition = p.edition
                                    reviewDelivery({
                                      scope: { space: space!.id, project: p.project },
                                      file: new File(
                                        [data.slice()],
                                        'delivery-' +
                                          edition.slice(0, 16) +
                                          (p.kind === 'backup' ? '.stpf' : '.wav'),
                                      ),
                                      kind: p.kind,
                                      edition,
                                      parent: p.parent_edition,
                                      expires: p.expires,
                                      producer: info.members.find((m) => m.id === p.sender)?.email ?? p.sender,
                                      client: user.email,
                                      project: info.projects.find((a) => a.id === p.project)?.title ?? p.project,
                                      request: async (request) => {
                                        await api(path + 'feedback', { id: p.id, edition, request })
                                      },
                                    })
                                    return
                                  }
                                  if (p.kind === 'payment') {
                                    displayItem({ id: p.id, payment: readUpdate(data, p.part) })
                                    return
                                  }
                                  if (p.kind === 'preview') {
                                    const { importMonoFile } = await import('./media/import')
                                    const file = new File([data.slice()], 'preview.wav', { type: 'audio/wav' })
                                    const source = await importMonoFile(file)
                                    if (source.frames > 240000 || source.hasMetadata)
                                      throw Error('Invalid audio preview.')
                                    displayItem({ id: p.id, url: URL.createObjectURL(file) })
                                    return
                                  }
                                  if ((p.kind === 'request' || p.kind === 'offer') && d.has('review')) {
                                    const file = new File([data.slice()], 'shared-' + p.kind + '.json', {
                                      type: 'application/json',
                                    })
                                    addresses.set(file, {
                                      space: space!.id,
                                      project: p.project,
                                      sender: p.sender,
                                      kind: p.kind,
                                      part: p.part,
                                    })
                                    onReview(file)
                                    return
                                  }
                                  save(
                                    'stemproof-' +
                                      p.kind +
                                      (['private', 'listening'].includes(p.kind)
                                        ? '.wav'
                                        : p.kind === 'backup'
                                          ? '.stpf'
                                          : p.kind === 'validators'
                                            ? '.toml'
                                            : '.json'),
                                    data.slice(),
                                  )
                                })
                              }
                            >
                              <KeyInput />
                              {(p.kind === 'request' || p.kind === 'offer') && (
                                <label className="consent-check">
                                  <input type="checkbox" name="review" />
                                  Open directly in Requests instead of saving a copy
                                </label>
                              )}
                            </Action>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )}
              </div>
            )}
            {activeTab === 'projects' && info && user && (
              <section className="team-panel" aria-labelledby="team-projects-title">
                <div className="sp-section-nav team-panel-head">
                  <div>
                    <h2 id="team-projects-title">Projects</h2>
                    <p className="sp-field-hint">
                      Manage access and setup for {space?.name ?? 'this workspace'}.
                    </p>
                  </div>
                  {producer && creation.toggle}
                </div>
                {producer && creation.form}
                {info.projects.length === 0 && !creation.creating ? (
                  <div className="studio-empty">
                    <strong>No shared projects yet</strong>
                    <p className="sp-field-hint">
                      {producer
                        ? 'Create a shared project to invite people and exchange encrypted files.'
                        : 'Ask a workspace administrator to add a shared project.'}
                    </p>
                  </div>
                ) : (
                  <div className="sp-card team-card p-0 overflow-hidden">
                    {info.projects.map((p) => {
                      const editing = renaming === p.id
                      return (
                        <div className="room-list team-row team-project" key={p.id + p.version}>
                          <div className="team-row-main project-title">
                            <SleevePrint id={p.id} />
                            <strong className="team-row-heading">
                              <bdi>{p.title}</bdi>
                            </strong>
                          </div>
                          <div className="team-row-actions">
                            {!user.guest && space && (
                              <>
                                {space.role === 'musician' && (
                                  <a
                                    className="sp-link-btn"
                                    href={'?space=' + space.id + '&project=' + p.id + '#invited'}
                                  >
                                    Set up signing and payout
                                  </a>
                                )}
                                {space.role === 'client' && (
                                  <a
                                    className="sp-link-btn"
                                    href={'?space=' + space.id + '&project=' + p.id + '#brief'}
                                  >
                                    Confirm campaign
                                  </a>
                                )}
                                {producer && (
                                  <a
                                    className="sp-link-btn"
                                    href={'?space=' + space.id + '&project=' + p.id + '#workspace'}
                                  >
                                    Open managed setup
                                  </a>
                                )}
                                {(producer || space.role === 'musician') && (
                                  <BindingControls space={space.id} project={p.id} />
                                )}
                                <a
                                  className="sp-link-btn"
                                  href={'?space=' + space.id + '&project=' + p.id + '#verify'}
                                >
                                  Review project WAV
                                </a>
                              </>
                            )}
                            {producer && !editing && (
                              <button
                                type="button"
                                className="sp-link-btn"
                                onClick={() => setRenaming(p.id)}
                              >
                                Rename project
                              </button>
                            )}
                          </div>
                          {producer && editing && (
                            <form
                              className="team-rename"
                              onSubmit={(e) => {
                                e.preventDefault()
                                const name = String(new FormData(e.currentTarget).get('name') ?? '')
                                setRenaming(undefined)
                                change('project', { id: p.id, version: p.version, name })
                              }}
                            >
                              <input
                                className="sp-input"
                                name="name"
                                aria-label="Project title"
                                defaultValue={p.title}
                                required
                                maxLength={100}
                                autoFocus
                              />
                              <button className="fc-btn fc-btn-primary fc-btn-sm">Save title</button>
                              <button
                                type="button"
                                className="fc-btn fc-btn-ghost fc-btn-sm"
                                onClick={() => setRenaming(undefined)}
                              >
                                Cancel
                              </button>
                            </form>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )}
            {activeTab === 'people' && info && user && (
              <section className="team-panel" aria-labelledby="team-people-title">
                <div className="sp-section-nav team-panel-head">
                  <div>
                    <h2 id="team-people-title">People</h2>
                    <p className="sp-field-hint">
                      Members of {space?.name ?? 'this workspace'} and their transfer keys.
                    </p>
                  </div>
                </div>
                {info.members.length === 0 ? (
                  <div className="team-empty">
                    <strong>No members yet</strong>
                    <p className="sp-field-hint">Invite people to this workspace to collaborate.</p>
                  </div>
                ) : (
                  <div className="sp-card team-card p-0 overflow-hidden">
                    {info.members.map((m) => (
                      <div className="room-list team-row" key={m.id + (m.project ?? '')}>
                        <div className="team-row-main">
                          <div className="team-row-title">
                            <strong>{m.email}</strong>
                            <span className="sp-badge sp-badge-neutral">{m.role}</span>
                            {m.project && (
                              <span className="sp-badge sp-badge-neutral">
                                {info.projects.find((p) => p.id === m.project)?.title ?? 'Project'}
                              </span>
                            )}
                            <span
                              className={
                                'sp-badge ' + (m.public_key ? 'sp-badge-pass' : 'sp-badge-neutral')
                              }
                            >
                              {m.public_key ? 'Transfer key registered' : 'No transfer key'}
                            </span>
                          </div>
                        </div>
                        <div className="team-row-actions">
                          {space?.role === 'owner' && m.role !== 'owner' && !m.project && (
                            <select
                              className="sp-select team-role-select"
                              aria-label={'Change role for ' + m.email}
                              value={m.role}
                              onChange={(e) => {
                                if (confirm('Change workspace permissions for ' + m.email + '?'))
                                  change('role', { id: m.id, access: e.target.value })
                              }}
                            >
                              {['admin', 'producer', 'editor', 'musician', 'reviewer'].map((r) => (
                                <option key={r}>{r}</option>
                              ))}
                            </select>
                          )}
                          {admin && m.id !== user.id && m.role !== 'owner' && (
                            <button
                              type="button"
                              className="sp-link-btn team-danger"
                              onClick={() => {
                                if (confirm('Remove access for ' + m.email + '?'))
                                  change('remove', { id: m.id, project: m.project })
                              }}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {producer && (
                  <Action
                    className="team-form team-invite"
                    label={linkOnly ? 'Create private invitation link' : 'Email invitation'}
                    primary
                    submit={(d) =>
                      void run(async () => {
                        const email = String(d.get('email'))
                        const prior = info.invitations.find(i => i.email === email.toLowerCase())
                        if (prior && !confirm('Replace the pending invitation for ' + email + ' to ' +
                          (info.projects.find(p => p.id === prior.project)?.title ?? 'the whole workspace') +
                          '? The previous link will stop working.')) return
                        const result = await api<{ fragment?: string }>(path + 'invite', {
                          replaces: prior?.id ?? null,
                          access: d.get('role'),
                          part: d.get('part'),
                          verified: true,
                          email,
                          project: d.get('project') || null,
                          ...(linkOnly && { link: true }),
                        })
                        setInviteLink(undefined)
                        if (linkOnly && result.fragment && joinHash.test(result.fragment))
                          setInviteLink({
                            email,
                            space: path,
                            url: location.origin + '/' + result.fragment,
                          })
                        await refresh()
                      })
                    }
                  >
                    <h3>Invite someone</h3>
                    <div className="team-field-grid">
                      <label className="sp-field">
                        Invite address
                        <input
                          className="sp-input"
                          type="email"
                          name="email"
                          placeholder="Email address"
                          required
                        />
                      </label>
                      <label className="sp-field">
                        Role
                        <select
                          className="sp-select"
                          name="role"
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value)}
                        >
                          {[
                            'musician',
                            ...(admin ? ['reviewer'] : []),
                            ...(guest || !admin
                              ? ['client']
                              : ['editor', 'producer', ...(space?.role === 'owner' ? ['admin'] : [])]),
                          ].map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </select>
                      </label>
                      {(guest || !admin) && inviteRole === 'musician' && (
                        <label className="sp-field">
                          Assigned part
                          <select className="sp-select" name="part" required defaultValue="">
                            <option value="">Choose a part</option>
                            <option>drums</option>
                            <option>bass</option>
                            <option>keys</option>
                          </select>
                        </label>
                      )}
                      {(guest || !admin) && (
                        <label className="sp-field">
                          Guest project
                          <select required className="sp-select" name="project" defaultValue={targetProject ?? ''}>
                            <option value="">Choose a project</option>
                            {info.projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.title}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                    <p className="sp-field-hint">
                      {linkOnly ? 'Share the private link yourself. No email is sent.' : 'We’ll email the invitation.'}{' '}
                      The recipient can also sign in with this address and accept in Inbox.
                    </p>
                    <div className="team-check-row">
                      <label className="consent-check">
                        <input
                          type="checkbox"
                          disabled={!admin}
                          checked={guest || !admin}
                          onChange={(e) => {
                            setGuest(e.target.checked)
                            setLinkOnly(false)
                            setInviteLink(undefined)
                            setInviteRole('musician')
                          }}
                        />
                        Limit access to one project
                      </label>
                      {(guest || !admin) && (
                        <label className="consent-check">
                          <input
                            type="checkbox"
                            checked={linkOnly}
                            onChange={(e) => setLinkOnly(e.target.checked)}
                          />
                          Create a private link instead of sending email
                        </label>
                      )}
                    </div>
                  </Action>
                )}
                {inviteLink?.space === path &&
                  info.invitations.some(
                    (i) => i.email === inviteLink.email.toLowerCase() && i.status === 'link created',
                  ) && (
                    <div className="sp-card-subtle team-invite-link">
                      <label className="sp-field">
                        {`Share privately with ${inviteLink.email}. Sign-in with this email is required within 24 hours.`}
                        <input
                          aria-label="Private invitation link"
                          className="sp-input sp-input-mono"
                          readOnly
                          value={inviteLink.url}
                          onFocus={(e) => e.target.select()}
                        />
                      </label>
                    </div>
                  )}
                {info.invitations.length > 0 && (
                  <>
                    <h3 className="team-subhead">Invitations</h3>
                    <div className="sp-card team-card p-0 overflow-hidden">
                      {info.invitations.map((i) => (
                        <div key={i.email} className="room-list team-row">
                          <div className="team-row-main">
                            <div className="team-row-title">
                              <strong>{i.email}</strong>
                              <span>{info.projects.find(p => p.id === i.project)?.title ?? 'Whole workspace'} · {i.status === 'link created' ? 'Private link' : 'Email'} · Expires {new Date(i.expires).toLocaleString()}</span>
                              <span className="sp-badge sp-badge-neutral">{i.role}</span>
                              {i.part && <span className="sp-badge sp-badge-neutral">{i.part}</span>}
                              <span className="sp-badge sp-badge-neutral">{i.status}</span>
                            </div>
                          </div>
                          <div className="team-row-actions">
                            <button
                              type="button"
                              className="sp-link-btn"
                              onClick={() =>
                                void run(async () => {
                                  const link = i.status === 'link created'
                                  const result = await api<{ fragment?: string }>(path + 'invite', {
                                    ...(link && { link: true }),
                                    replaces: i.id,
                                    email: i.email,
                                    access: i.role,
                                    part: i.part,
                                    project: i.project,
                                    verified: true,
                                  })
                                  if (result.fragment && joinHash.test(result.fragment))
                                    setInviteLink({ email: i.email, space: path, url: location.origin + '/' + result.fragment })
                                  await refresh()
                                })
                              }
                            >
                              {i.status === 'link created' ? 'Replace private link' : 'Resend and cancel old link'}
                            </button>
                            <button
                              type="button"
                              className="sp-link-btn team-danger"
                              onClick={() => change('cancel', { email: i.email })}
                            >
                              Cancel invitation
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}
            {activeTab === 'keys' && info && user && (
              <section className="team-panel" aria-labelledby="team-keys-title">
                <div className="sp-section-nav team-panel-head">
                  <div>
                    <h2 id="team-keys-title">Encrypted transfers</h2>
                    <p className="sp-field-hint">
                      Download an encrypted transfer key and keep a secure backup. Register its public
                      fingerprint below. Reopen the same backup on other devices. A replacement key only
                      works for new files.
                    </p>
                  </div>
                </div>
                <div className="team-key-grid">
                  <div className="team-key-card">
                    <h3>New transfer key</h3>
                    <Action
                      className="team-form"
                      label="Download new key"
                      submit={(d) =>
                        void run(async () => {
                          const key = await generate(String(d.get('pass')))
                          save('stemproof-transfer.asc', key.privateKey)
                          tell('Reopen your downloaded key to register it.')
                        })
                      }
                    >
                      <label className="sp-field">
                        New transfer passphrase
                        <input
                          className="sp-input"
                          type="password"
                          name="pass"
                          autoComplete="new-password"
                          required
                          minLength={16}
                          placeholder="At least 16 characters"
                          aria-label="New transfer passphrase"
                        />
                      </label>
                    </Action>
                  </div>
                  <div className="team-key-card">
                    <h3>Use a saved key</h3>
                    <Action
                      className="team-form"
                      label="Register or rotate key"
                      primary
                      submit={(d) =>
                        void run(async () => {
                          const encrypted = await backup(d)
                          const key = (await vault(encrypted, String(d.get('pass')))).publicKey
                          const fp = await identify(key)
                          const current = info.members.find((m) => m.id === user.id)?.public_key
                          if (
                            current &&
                            current !== key &&
                            !confirm(
                              'Replace the registered key? Keep your old backup to read older transfers.',
                            )
                          )
                            return
                          if (principal !== user.id) throw Error('Account changed. Sign in again.')
                          await api('key', { key })
                          if (principal === user.id && d.has('remember')) rememberTransfer(user.id, encrypted)
                          else forgetTransfer()
                          display(fp)
                          await refresh()
                        })
                      }
                    >
                      <KeyInput registering />
                      <label className="consent-check">
                        <input type="checkbox" name="remember" /> Keep the encrypted key in this tab until
                        sign-out or reload. You’ll still need your passphrase.
                      </label>
                    </Action>
                  </div>
                </div>
                <div className="team-key-footer">
                  <div className="team-row-actions">
                    <button
                      type="button"
                      className="sp-link-btn"
                      onClick={() =>
                        void run(async () => {
                          const key = info.members.find((m) => m.id === user.id)?.public_key
                          if (key) display(await identify(key))
                          else tell('Register an encryption key first.')
                        })
                      }
                    >
                      Show my fingerprint
                    </button>
                    <button
                      type="button"
                      className="sp-link-btn team-danger"
                      onClick={() =>
                        void run(async () => {
                          await api('key', { key: null })
                          forgetTransfer()
                          display('')
                          await refresh()
                        })
                      }
                    >
                      Unregister key
                    </button>
                  </div>
                  {fingerprint && (
                    <p className="team-fingerprint">
                      Your transfer fingerprint <code>{fingerprint}</code>
                    </p>
                  )}
                  {!info.parcels.length && (
                    <p className="sp-field-hint">
                      No active transfers. Use Share beside a request, response or permitted delivery to
                      send a file.
                    </p>
                  )}
                </div>
              </section>
            )}
            {activeTab === 'account' && user && (
              <section className="team-panel" aria-labelledby="team-account-title">
                <div className="sp-section-nav team-panel-head">
                  <div>
                    <h2 id="team-account-title">Account</h2>
                    <p className="sp-field-hint">Signed in as {user.email}.</p>
                  </div>
                </div>
                <div className="team-head-actions">
                  {user && !user.guest && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      disabled={busy}
                      onClick={() => setShowProfile(true)}
                    >
                      Profile and setup progress
                    </button>
                  )}
                  {user && !user.guest && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api('renew', {})
                          tell('Session renewed for 12 hours. Restart any pending enrollment.')
                        })
                      }
                    >
                      Renew session
                    </button>
                  )}
                  {user && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await account.logout()
                        })
                      }
                    >
                      Sign out
                    </button>
                  )}
                </div>
                <div className="team-account-grid">
                  {!user.guest && (
                    <div className="team-key-card">
                      <h3>New workspace</h3>
                      <Action
                        className="team-form"
                        label="Create workspace"
                        submit={(data) =>
                          void run(async () => {
                            const id = crypto.randomUUID()
                            await api('spaces', { id, name: data.get('name') })
                            await Promise.all([refresh(id), account.refresh()])
                            location.hash = teamLinks.projects
                          })
                        }
                      >
                        <label className="sp-field">
                          Workspace name
                          <input
                            className="sp-input"
                            name="name"
                            required
                            maxLength={100}
                            placeholder="Name your workspace"
                          />
                        </label>
                      </Action>
                    </div>
                  )}
                  <div className="team-key-card">
                    <h3>Notifications</h3>
                    <label className="consent-check">
                      <input
                        type="checkbox"
                        checked={user.notifications}
                        onChange={(e) => {
                          const notifications = e.target.checked
                          void run(async () => {
                            await api('preferences', { notifications })
                            await refresh()
                          })
                        }}
                      />
                      Email me about new transfers
                    </label>
                  </div>
                </div>
                {!user.guest && (
                  <>
                    <h3 className="team-subhead">Recent activity</h3>
                    {info && info.activity.length > 0 ? (
                      <div className="sp-card team-card p-0 overflow-hidden">
                        {info.activity.map((a, i) => (
                          <div className="room-list team-row" key={i}>
                            <div className="team-row-main">
                              <strong className="team-row-heading">{a.action}</strong>
                              <p className="sp-field-hint">
                                {`${a.email} · ${new Date(a.at).toLocaleString()}`}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="room-note">No recent activity in this workspace.</p>
                    )}
                  </>
                )}
              </section>
            )}
          </fieldset>
        )}
        {user && info && (
          <Dialog.Root open={showDeliveries} onOpenChange={setShowDeliveries}>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim" />
              <Dialog.Content className="inspector inspector-wide" aria-label="Delivery history">
                <div className="sp-modal-head">
                  <div>
                    <Dialog.Title>Delivery history ({info.deliveries.length})</Dialog.Title>
                    <Dialog.Description>
                      Retrievals count encrypted transfers over the last 30 days. Saved copies cannot be
                      recalled.
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      aria-label="Close"
                    >
                      <IconX size={15} />
                    </button>
                  </Dialog.Close>
                </div>
                <div className="mt-3">
                  {info.deliveries.map((d) => {
                    const expired = Date.parse(d.expires) <= Date.now()
                    return (
                      <div key={d.id} className="room-list">
                        <div className="break-all">
                          <strong>
                            {info.projects.find((p) => p.id === d.project)?.title} · {d.kind}
                          </strong>
                          <p>
                            {info.members.find((m) => m.id === d.recipient)?.email ?? 'Former participant'}
                          </p>
                          <p>Edition {d.edition}</p>
                          {d.parent_edition && <p>Original {d.parent_edition}</p>}
                          <p>
                            {d.revoked ? 'Revoked' : expired ? 'Expired' : 'Expires'}{' '}
                            {!d.revoked && new Date(d.expires).toLocaleString()}
                          </p>
                          <p>
                            {d.reads} retrievals{' '}
                            {d.last_read && '· Last ' + new Date(d.last_read).toLocaleString()}
                          </p>
                          {d.requests.map((r) => (
                            <p key={r.request}>
                              Requested · {changes[r.request]} · {new Date(r.at).toLocaleString()}
                            </p>
                          ))}
                          {d.requests.some((r) => r.request === 'shorter') && (
                            <a
                              href="#editor"
                              className="fc-btn fc-btn-secondary fc-btn-sm mt-2"
                              onClick={() => setShowDeliveries(false)}
                            >
                              Check original in Editor
                            </a>
                          )}
                        </div>
                        {!expired && !d.revoked && (
                          <button
                            type="button"
                            className="fc-btn fc-btn-secondary fc-btn-sm"
                            onClick={() => {
                              if (confirm('End hosted access? Existing downloads will remain.'))
                                change('revoke', { id: d.id })
                            }}
                          >
                            Revoke delivery
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        )}
      </section>
    </>
  )
}

function BindingControls({ space, project }: { space: string; project: string }) {
  const [state, set] = useState<{ revision: number; id: string; part: string }>()
  const [message, report] = useState('')
  const base = '/api/v2/spaces/' + space + '/projects/' + project + '/'
  async function manage() {
    report('')
    try {
      const result = await fetch(base + 'trust', { redirect: 'error', cache: 'no-store' })
      if (!result.ok) throw Error()
      const info = await result.json()
      if (!info.automatic || !info.bindings.length) {
        report('No active automatic registration for this account.')
        return
      }
      const binding = info.bindings[0]
      set({ revision: info.revision, id: binding.id, part: binding.part })
    } catch {
      report('Sign in again to check your key.')
    }
  }
  return (
    <div>
      {!state ? (
        <button className="sp-link-btn" type="button" onClick={() => void manage()}>
          My registration
        </button>
      ) : (
        <button
          className="sp-link-btn"
          type="button"
          onClick={async () => {
            if (
              !confirm(
                'Withdraw your ' +
                  state.part +
                  ' key now? This stops new checkout under the current policy and preserves earlier payments.',
              )
            )
              return
            try {
              const r = await fetch(base + 'revocations', {
                method: 'POST',
                redirect: 'error',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  operationId: crypto.randomUUID(),
                  expectedRevision: state.revision,
                  bindingId: state.id,
                  effectiveAt: new Date().toISOString(),
                  reasonCode: 'withdrawn',
                }),
              })
              if (!r.ok) throw Error()
              report('Registration withdrawn.')
            } catch {
              report('Withdrawal could not be confirmed. Check your registration again.')
            } finally {
              set(undefined)
            }
          }}
        >
          Withdraw {state.part} registration
        </button>
      )}
      {message && (
        <p className="room-note" role="status">
          {message}
        </p>
      )}
    </div>
  )
}

export function KeyInput({ registering = false }: { registering?: boolean }) {
  const available = useSyncExternalStore(watchTransfer, () => !!rememberedTransfer(principal))
  const [other, replace] = useState(false)
  return (
    <>
      {!registering && available && !other ? (
        <div className="flex flex-wrap gap-2">
          <input name="remembered" type="hidden" value="yes" />
          <span>Encrypted key in this tab</span>
          <button className="sp-link-btn" type="button" onClick={() => replace(true)}>
            Use another key
          </button>
          <button className="sp-link-btn" type="button" onClick={forgetTransfer}>
            Forget key
          </button>
        </div>
      ) : (
        <label className="sp-field">
          Transfer key
          <input type="file" className="sp-input" name="backup" required accept=".asc" />
        </label>
      )}
      <label className="sp-field">
        Transfer passphrase
        <input className="sp-input" type="password" name="pass" required autoComplete="off" />
      </label>
    </>
  )
}
