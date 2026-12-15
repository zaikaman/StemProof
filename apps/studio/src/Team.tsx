import { changes, Dialog, IconInfo, IconX, reviewDelivery, type Change, projectScope, SymbolIcon } from '@stemproof/ui'
import { ContributorPayment } from './orders/PaymentStatus'
import { readUpdate } from './orders/paymentUpdate'
import { principal } from './orders/db'
import { LinkRow } from './Room'
import { Collaboration } from './Sharing'
import { isWebOrigin } from './webOrigin'
import { useContext, useEffect, useState } from 'react'
import { generate, identify, seal, unseal, checksum, vault } from './sealed'
import { addresses, type Share, type ParcelKind } from './shareContext'

type Space = { id: string; name: string; role: string; project: string | null }
type User = {
  id: string
  email: string
  guest: boolean
  notifications: boolean
  spaces: Space[]
  profile: { displayName: string; setup: string }
}
const membership = (s: Space) => s.id + (s.project ? '/' + s.project : '')
const joinHash = /^#join\/[a-f0-9]{64}$/
function rememberInvite() {
  if (!joinHash.test(location.hash)) return
  try {
    sessionStorage.setItem('sp-join', JSON.stringify({ hash: location.hash, until: Date.now() + 600000 }))
  } catch {
    /* Reopen the original invitation if tab storage is disabled. */
  }
}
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
  notices: { id: string; kind: string; part: string | null; opened: string | null }[]
  projects: Project[]
  members: Member[]
  activity: { action: string; email: string; at: string }[]
  parcels: Parcel[]
  invitations: { email: string; role: string; part: string | null; project: string | null; status: string }[]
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
      }
      fail(e instanceof Error ? e.message : 'Workspace unavailable.')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (available) void run(() => refresh())
  }, [available])
  return {
    space,
    info,
    user,
    run,
    tell,
    path,
    refresh,
    busy,
    header: (
      <>
        {!isWebOrigin() ? (
          <p>Open the web installation to use shared workspaces. Local projects work without an account.</p>
        ) : (
          login &&
          !user &&
          !busy && (
            <>
              <a
                className="fc-btn fc-btn-primary"
                onClick={rememberInvite}
                href={base + (joinHash.test(location.hash) ? 'login?resume=join' : 'login')}
              >
                Sign in with email
              </a>
              <p className="room-note">
                Use your provider to recover account access. Reopen the invitation if it doesn’t return here.
                Signing and transfer keys still need their own backups.
              </p>
            </>
          )
        )}
        {user && (
          <div className="room-list">
            <span>
              {user.email} · {space?.role ?? 'Personal account'}
            </span>
            {!!user.spaces.length && (
              <select
                aria-label="Workspace"
                disabled={busy}
                className="sp-select"
                value={id}
                onChange={(e) => void run(() => refresh(e.target.value))}
              >
                {user.spaces.map((s) => (
                  <option key={membership(s)} value={membership(s)}>
                    {s.name} · {s.role}
                    {s.project ? ' · ' + s.project.slice(0, 8) : ''}
                  </option>
                ))}
              </select>
            )}
            <button className="sp-link-btn" onClick={() => void run(() => refresh())}>
              Refresh
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="sp-alert sp-alert-fail">
            {error}
          </p>
        )}
        <p role="status">{busy ? 'Working…' : message}</p>
      </>
    ),
  }
}
export function TeamSummary() {
  const { info, user, space, busy } = useTeam()
  const unread = info?.parcels
    .filter((p) => !p.opened && p.recipient === user?.id)
    .sort((a, b) => Date.parse(a.expires) - Date.parse(b.expires)) ?? []
  const first = unread[0]
  const count = unread.length + (info?.notices.filter((n) => !n.opened).length ?? 0)
  const next = first
    ? [first.part, first.kind].filter(Boolean).join(' ') + ' expires ' + new Date(first.expires).toLocaleString()
    : 'Review invitations, payment updates and delivery history.'
  return (
    <LinkRow
      href="#team"
      title={info && space ? space.name + ' · ' + count + ' unread' : 'Team inbox'}
      detail={busy ? 'Checking requests…' : info ? next : 'Open Team to check your session and project access.'}
      icon={<SymbolIcon name="team" />}
    />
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
  const { header, space, info, path, run, busy, tell } = useTeam()
  return (
    <div className="w-full">
      {header}
      {space &&
        (['owner', 'admin', 'producer'].includes(space.role) ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const project = new FormData(e.currentTarget).get('project')
              void run(async () => {
                await api(path + 'invite', { email, project, access: 'musician', part, verified: true })
                tell(
                  'Invitation queued for ' +
                    email +
                    '. Share the request after confirming their transfer key.',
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
      <a href="#team" className="sp-link-btn">
        Manage Team projects
      </a>
    </div>
  )
}
export function Send({ file }: { file: Share }) {
  const { header, busy, info, user, path, run, tell } = useTeam()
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
                    (['quote', 'consent'].includes(file.kind)
                      ? ['owner', 'admin', 'producer'].includes(m.role)
                      : ['offer', 'request', 'payment', 'preview'].includes(file.kind)
                        ? m.role === 'musician'
                        : ['private', 'backup', 'listening'].includes(file.kind)
                          ? ['editor', 'reviewer'].includes(m.role)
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
}: {
  label: string
  children?: React.ReactNode
  submit: (data: FormData) => void
}) {
  return (
    <form
      className="room-list"
      onSubmit={(e) => {
        e.preventDefault()
        submit(new FormData(e.currentTarget))
      }}
    >
      {children}
      <button className="fc-btn fc-btn-secondary">{label}</button>
    </form>
  )
}
export default function Team({ onReview }: { onReview: (file: File) => void }) {
  const { header, space, path, busy, run, tell, user, info, refresh } = useTeam()
  const [fingerprint, display] = useState('')
  useEffect(() => {
    if (location.search !== '?resume=join' || location.hash !== '#team') return
    let hash = '#team'
    try {
      const saved = JSON.parse(sessionStorage.getItem('sp-join') ?? 'null')
      sessionStorage.removeItem('sp-join')
      if (saved?.until > Date.now() && joinHash.test(saved.hash)) hash = saved.hash
    } catch {
      /* Only a validated local fragment can be restored. */
    }
    history.replaceState(null, '', '/' + hash)
    if (hash === '#team') tell('Reopen your invitation to continue.')
  }, [])
  const token = location.hash.match(/^#join\/([a-f0-9]{64})$/)?.[1]
  const admin = space && ['admin', 'owner'].includes(space.role)
  const producer = admin || space?.role === 'producer'
  const change = (route: string, body: unknown) =>
    void run(async () => {
      await api(path + route, body)
      await refresh()
    })
  const [inviteRole, setInviteRole] = useState('musician')
  const [guest, setGuest] = useState(false)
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
  const [showSignInHelp, setShowSignInHelp] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [showDeliveries, setShowDeliveries] = useState(false)
  async function backup(data: FormData) {
    const file = data.get('backup')
    if (!(file instanceof File) || file.size > 65536) throw Error('Select your encrypted sharing key.')
    return file.text()
  }
  const available = useContext(Collaboration)
  if (!available)
    return (
      <section className="room">
        <h1 className="fc-page-title">Collaborate with local files</h1>
        <p className="room-note">
          Team sign-in and sharing are unavailable. Exchange files privately or reopen Team when the connected
          workspace is ready.
        </p>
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
        {isWebOrigin() && (
          <div className="mt-4">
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
                    <code className="sp-mono">pnpm --filter @stemproof/workspace-service start</code> on port
                    8788, or open the deployed HTTPS site.
                  </p>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </div>
        )}
      </section>
    )
  return (
    <section className="room">
      <h1 className="fc-page-title">Team workspace</h1>
      <p className="room-note">
        Workspace names, project titles and membership are visible to the service. Use project codes for
        sensitive work. Files are encrypted on your device. Signing keys stay separate.
      </p>
      {header}
      <fieldset disabled={busy} className="fieldset-reset">
        {token && location.protocol === 'https:' && (
          <Action
            label="Accept invitation"
            submit={() =>
              void run(async () => {
                const result = await api<{ guest: boolean }>('accept', { token })
                history.replaceState(null, '', '/#team')
                if (result.guest) location.reload()
                else await refresh()
              })
            }
          >
            Sign in with the invited address. Legacy guest links expire after seven days and cannot enroll
            keys.
            {user && !user.guest && (
              <button
                type="button"
                className="sp-link-btn"
                onClick={() =>
                  void run(async () => {
                    await api('accept', { token, decline: true })
                    history.replaceState(null, '', '/#team')
                    tell('Invitation declined.')
                  })
                }
              >
                Decline invitation
              </button>
            )}
          </Action>
        )}
        {user && (
          <>
            {!user.guest && (
              <>
                <div className="flex flex-wrap items-center gap-2 my-3">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => setShowProfile(true)}
                  >
                    Profile and setup progress
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-ghost fc-btn-sm"
                    onClick={() =>
                      void run(async () => {
                        await api('renew', {})
                        tell('Session renewed for 12 hours. Restart any pending enrollment.')
                      })
                    }
                  >
                    Renew session
                  </button>
                </div>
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
                        <Action
                          key={user.id}
                          label="Save profile"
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
                      </div>
                    </Dialog.Content>
                  </Dialog.Portal>
                </Dialog.Root>
              </>
            )}
            {!user.guest && (
              <Action
                label="Create workspace"
                submit={(data) =>
                  void run(async () => {
                    const id = crypto.randomUUID()
                    await api('spaces', { id, name: data.get('name') })
                    await refresh(id)
                  })
                }
              >
                <input
                  className="sp-input"
                  name="name"
                  required
                  maxLength={100}
                  placeholder="Workspace name"
                  aria-label="Workspace name"
                />
              </Action>
            )}
            {info && (
              <>
                <h2>Projects</h2>
                {info.projects.map((p) => (
                  <Action
                    key={p.id + p.version}
                    label={producer ? 'Rename project' : 'Refresh'}
                    submit={(d) =>
                      producer
                        ? change('project', { id: p.id, version: p.version, name: d.get('name') })
                        : void run(() => refresh())
                    }
                  >
                    <input
                      className="sp-input"
                      name="name"
                      aria-label="Project title"
                      readOnly={!producer}
                      defaultValue={p.title}
                      required
                      maxLength={100}
                    />
                    {!user?.guest && space && (
                      <>
                        {space.role === 'musician' && (
                          <a
                            className="sp-link-btn"
                            href={'?space=' + space.id + '&project=' + p.id + '#invited'}
                          >
                            Set up signing and payout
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
                        <a
                          className="sp-link-btn"
                          href={'?space=' + space.id + '&project=' + p.id + '#verify'}
                        >
                          Review project WAV
                        </a>
                      </>
                    )}
                  </Action>
                ))}
                {producer && (
                  <Action
                    label="Create shared project"
                    submit={(d) =>
                      change('project', { id: crypto.randomUUID(), version: 0, name: d.get('name') })
                    }
                  >
                    <input
                      className="sp-input"
                      required
                      maxLength={100}
                      name="name"
                      placeholder="Project code"
                      aria-label="Project code"
                    />
                  </Action>
                )}
                <h2>People</h2>
                {info.members.map((m) => (
                  <div className="room-list" key={m.id + (m.project ?? '')}>
                    <div>
                      {m.email} · {m.role}
                      {m.project && ' · ' + info.projects.find((p) => p.id === m.project)?.title}
                      <p className="sp-field-hint">
                        {m.public_key ? 'Transfer key registered' : 'No transfer key'}
                      </p>
                    </div>
                    {space?.role === 'owner' && m.role !== 'owner' && !m.project && (
                      <select
                        className="sp-select"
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
                        className="sp-link-btn"
                        onClick={() => {
                          if (confirm('Remove access for ' + m.email + '?'))
                            change('remove', { id: m.id, project: m.project })
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                {producer && (
                  <>
                    {admin && (
                      <Action
                        label="Email invitation"
                        submit={(d) =>
                          change('invite', {
                            access: d.get('role'),
                            part: d.get('part'),
                            verified: true,
                            email: d.get('email'),
                            project: d.get('project') || null,
                          })
                        }
                      >
                        <input
                          className="sp-input"
                          type="email"
                          name="email"
                          aria-label="Invite address"
                          placeholder="Email address"
                          required
                        />
                        <label>
                          <input
                            type="checkbox"
                            checked={guest}
                            onChange={(e) => {
                              setGuest(e.target.checked)
                              setInviteRole('musician')
                            }}
                          />{' '}
                          Limit access to one project
                        </label>
                        <select
                          className="sp-select"
                          name="role"
                          aria-label="Role"
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value)}
                        >
                          {[
                            'musician',
                            'reviewer',
                            ...(guest
                              ? []
                              : ['editor', 'producer', ...(space?.role === 'owner' ? ['admin'] : [])]),
                          ].map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </select>
                        {guest && inviteRole === 'musician' && (
                          <select className="sp-select" name="part" aria-label="Assigned part" required>
                            <option value="">Choose a part</option>
                            <option>drums</option>
                            <option>bass</option>
                            <option>keys</option>
                          </select>
                        )}
                        {guest && (
                          <select required className="sp-select" aria-label="Guest project" name="project">
                            <option value="">Choose a project</option>
                            {info.projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.title}
                              </option>
                            ))}
                          </select>
                        )}
                      </Action>
                    )}
                    {info.invitations.map((i) => (
                      <div key={i.email} className="room-list">
                        {i.email} · {i.role} {i.part} · {i.status}
                        <button
                          className="sp-link-btn"
                          onClick={() =>
                            change('invite', {
                              email: i.email,
                              access: i.role,
                              part: i.part,
                              project: i.project,
                              verified: true,
                            })
                          }
                        >
                          Resend and cancel old link
                        </button>
                        <button className="sp-link-btn" onClick={() => change('cancel', { email: i.email })}>
                          Cancel invitation
                        </button>
                      </div>
                    ))}
                  </>
                )}
                <h2>Encrypted transfers</h2>
                <p className="room-note">
                  Download an encrypted transfer key and keep a secure backup. Register its public fingerprint
                  below. Reopen the same backup on other devices. A replacement key only works for new files.
                </p>
                <Action
                  label="Download new key"
                  submit={(d) =>
                    void run(async () => {
                      const key = await generate(String(d.get('pass')))
                      save('stemproof-transfer.asc', key.privateKey)
                      tell('Reopen your downloaded key to register it.')
                    })
                  }
                >
                  <input
                    className="sp-input"
                    type="password"
                    name="pass"
                    autoComplete="new-password"
                    required
                    minLength={16}
                    placeholder="New passphrase, at least 16 characters"
                    aria-label="New transfer passphrase"
                  />
                </Action>
                <Action
                  label="Register or rotate key"
                  submit={(d) =>
                    void run(async () => {
                      const key = (await vault(await backup(d), String(d.get('pass')))).publicKey
                      const fp = await identify(key)
                      const current = info.members.find((m) => m.id === user.id)?.public_key
                      if (
                        current &&
                        current !== key &&
                        !confirm('Replace the registered key? Keep your old backup to read older transfers.')
                      )
                        return
                      await api('key', { key })
                      display(fp)
                      await refresh()
                    })
                  }
                >
                  <KeyInput />
                </Action>
                {fingerprint && (
                  <p>
                    Your transfer fingerprint <code>{fingerprint}</code>
                  </p>
                )}
                <button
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
                  className="sp-link-btn ml-3"
                  onClick={() =>
                    void run(async () => {
                      await api('key', { key: null })
                      display('')
                      await refresh()
                    })
                  }
                >
                  Unregister key
                </button>
                {!info.parcels.length && (
                  <p className="room-note">
                    No active transfers. Use Share beside a request, response or permitted delivery to send a
                    file.
                  </p>
                )}
                {!!info.deliveries?.length && (
                  <div className="my-4">
                    <button
                      type="button"
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      onClick={() => setShowDeliveries(true)}
                    >
                      Delivery history ({info.deliveries.length})
                    </button>
                    <Dialog.Root open={showDeliveries} onOpenChange={setShowDeliveries}>
                      <Dialog.Portal>
                        <Dialog.Overlay className="scrim" />
                        <Dialog.Content className="inspector inspector-wide" aria-label="Delivery history">
                          <div className="sp-modal-head">
                            <div>
                              <Dialog.Title>Delivery history ({info.deliveries.length})</Dialog.Title>
                              <Dialog.Description>
                                Retrievals count encrypted transfers over the last 30 days. Saved copies
                                cannot be recalled.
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
                                      {info.members.find((m) => m.id === d.recipient)?.email ??
                                        'Former participant'}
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
                                        Requested · {changes[r.request]} ·{' '}
                                        {new Date(r.at).toLocaleString()}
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
                  </div>
                )}
                <h2 id="inbox">
                  Inbox ·{' '}
                  {info.parcels.filter((p) => !p.opened && p.recipient === user.id).length +
                    info.notices.filter((n) => !n.opened).length}{' '}
                  unread
                </h2>
                <select
                  className="sp-select"
                  aria-label="Filter inbox"
                  value={filter}
                  onChange={(e) => filterBy(e.target.value)}
                >
                  {[
                    'all',
                    'unread',
                    'sent',
                    'declined',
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
                    <option key={k}>{k}</option>
                  ))}
                </select>
                {info.notices
                  .filter((n) => filter === 'all' || filter === n.kind || (filter === 'unread' && !n.opened))
                  .map((n) => (
                    <div className="room-list" key={n.id}>
                      Invitation {n.kind} · {n.part}
                      {!n.opened && (
                        <button className="sp-link-btn" onClick={() => change('opened', { id: n.id })}>
                          Mark read
                        </button>
                      )}
                    </div>
                  ))}
                {info.parcels
                  .filter(
                    (p) =>
                      filter === 'all' ||
                      (filter === 'sent'
                        ? p.sender === user.id
                        : p.recipient === user.id && (filter === 'unread' ? !p.opened : filter === p.kind)),
                  )
                  .map((p) => (
                    <div key={p.id} className="room-list">
                      <div>
                        {info.projects.find((a) => a.id === p.project)?.title} · {p.part} {p.kind}{' '}
                        {!p.opened && p.recipient === user.id && '· Unread'} ·{' '}
                        {p.sender === user.id ? 'Sent to ' : 'From '}
                        {info.members.find((m) => m.id === (p.sender === user.id ? p.recipient : p.sender))
                          ?.email ?? 'Former participant'}
                        <p className="sp-field-hint">Expires {new Date(p.expires).toLocaleString()}</p>
                      </div>
                      {opened?.id === p.id && opened.payment && (
                        <ContributorPayment update={opened.payment} />
                      )}
                      {opened?.id === p.id && opened.url && (
                        <div>
                          <audio controls aria-label="Producer preview" src={opened.url} />
                          <p>Preview only. Match your own original WAV in Requests before signing.</p>
                        </div>
                      )}
                      {p.recipient === user.id && ['quote', 'consent', 'brief'].includes(p.kind) && (
                        <a
                          className="sp-link-btn"
                          href={'?space=' + space!.id + '&project=' + p.project + '#workspace'}
                        >
                          Open project for review
                        </a>
                      )}
                      {p.recipient === user.id && (
                        <Action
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
                      <button
                        className="sp-link-btn"
                        onClick={() => {
                          if (confirm('End access? Existing downloads will remain.'))
                            change('revoke', { id: p.id })
                        }}
                      >
                        Revoke access
                      </button>
                    </div>
                  ))}
                {!user.guest && (
                  <>
                    <h2>Recent activity</h2>
                    {info.activity.map((a, i) => (
                      <p className="room-note" key={i}>
                        {a.action} · {a.email} · {new Date(a.at).toLocaleString()}
                      </p>
                    ))}
                  </>
                )}
              </>
            )}
            <label className="room-list">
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
            <button
              className="fc-btn fc-btn-secondary"
              onClick={() =>
                void run(async () => {
                  await api('logout', {})
                  history.replaceState(null, '', '/#app')
                  location.reload()
                })
              }
            >
              Sign out
            </button>
          </>
        )}
      </fieldset>
    </section>
  )
}
export function KeyInput() {
  return (
    <>
      <input
        type="file"
        className="sp-input"
        aria-label="Transfer key"
        name="backup"
        required
        accept=".asc"
      />
      <input
        className="sp-input"
        type="password"
        name="pass"
        required
        placeholder="Transfer passphrase"
        autoComplete="off"
        aria-label="Transfer passphrase"
      />
    </>
  )
}
