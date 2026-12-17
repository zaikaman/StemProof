import { Contributor } from './Contributor'
import { useWallet } from './wallet/WalletContext'
import { signWalletEdition } from './wallet/edition'
import { Reviewer } from './trust/Reviewer'
import { Progress } from './Progress'
import { Sharing, useCollaboration } from './Sharing'
import { Library, type Entry } from './Library'
import { RecutPanel } from './recut/RecutPanel'
import { Handoff } from './Handoff'
import { Settings } from './Settings'
import { lazy, Suspense } from 'react'
import { downloadBytes as downloadReview } from './trust/PolicyEnroll'
import { navigation, reviewKit, teamSection } from '@stemproof/ui'
const Team = lazy(() => import('./Team'))
import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  AppShell,
  Dialog,
  Fingerprint,
  IconExternalLink,
  IconFolder,
  IconInfo,
  IconKey,
  IconLayers,
  IconShieldCheck,
  IconX,
  StudioHeading,
  StatusBadge,
  type NavGroup,
} from '@stemproof/ui'
import { homeHref } from '@stemproof/ui/site'
import { testnetAccountUrl, testnetContractUrl, testnetTxUrl, type SignedOrder } from '@stemproof/stellar'
import { validateOrder } from '@stemproof/generated/stemproof.js'
import { PayoutConnection } from './offers/PayoutConnection'
import { PurchasedStudio } from './timeline/Studio'
import { ProjectForm } from './orders/ProjectForm'
import { db, type OrderRecord } from './orders/db'
import { saveOrder } from './orders/journal'
import { OrderHistory } from './orders/OrderHistory'
import { CheckoutReview, signedOrder } from './orders/CheckoutReview'
import { ReceiptPanel } from './receipts/ReceiptPanel'
import { ReceiptClient } from './receipts/client'
import { resumeCollection } from './receipts/collect'
import { TrustSetup } from './trust/TrustSetup'
import { Provenance, stillCurrent, projectScope } from '@stemproof/ui'
import type { TrustBundle } from './trust/PolicyEnroll'
import { DemoStart } from './demo/DemoStart'
import { LiveOrder, PilotSetup } from './demo/LiveOrder'
import { checkedFile, orders } from './demo/Fixtures'
import { formatXlm, totalStroops } from './orders/money'
import { WalletProvider, WalletTopbarButton } from './wallet/WalletContext'
import { useAccount } from './AccountBoundary'
import { AccountMenu } from './AccountMenu'
import { isLiveSite } from './webOrigin'

const collector = new ReceiptClient(import.meta.env.VITE_RECEIPT_ORIGIN || 'http://127.0.0.1:8787')

type OrderTarget = { key: string; edition?: string | undefined }

function Workspace({ trust, entry, target }: { target: OrderTarget | undefined; trust: TrustBundle; entry: Entry | undefined }) {
  const { policy, bytes, validators } = trust
  const [view, setView] = useState<'history' | 'project' | 'review' | 'mix'>(
    entry && !entry.status ? 'project' : 'history',
  )
  const [selected, setSelected] = useState(entry)
  const [mixKey, setMixKey] = useState('')
  const [key, setKey] = useState('')
  const [order, setOrder] = useState<OrderRecord>()
  const [error, setError] = useState('')
  const [showReviewDetails, setShowReviewDetails] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void resumeCollection(bytes, validators, collector, controller.signal).catch(() =>
      setError('Evidence polling stopped. Reopen the workspace to retry.'),
    )
    return () => controller.abort()
  }, [bytes, validators])

  useEffect(() => {
    if (!key) return
    const sub = liveQuery(() => db.orders.get(key)).subscribe({
      next: setOrder,
      error: () => setError('Order unavailable. Check local storage.'),
    })
    return () => sub.unsubscribe()
  }, [key])

  function select(id: string) {
    setKey(id)
    setView('review')
    setError('')
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    if (target) {
      let active = true
      void db.orders.get(target.key).then(row => {
        if (!active) return
        if (!row || row.profile !== policy.epoch ||
            validateOrder(new TextEncoder().encode(JSON.stringify(signedOrder(row))), bytes) !== row.digest)
          throw Error()
        select(row.key)
      }).catch(() => {
        if (active) setError('Could not open this order. Check the original workspace and policy.')
      })
      return () => { active = false }
    }
    if (!entry?.status) return
    void db.orders
      .where('profile')
      .equals(policy.epoch)
      .filter(
        (o) =>
          o.purchase.checkout === policy.checkout &&
          o.purchase.orderId === entry.data.project.orderId &&
          o.purchase.payer === entry.data.project.payer,
      )
      .first()
      .then((o) => (o ? select(o.key) : setError('Reopen this order under the original workspace.')))
  }, [entry, policy, target, bytes])
  async function save(value: SignedOrder) {
    const digest = validateOrder(new TextEncoder().encode(JSON.stringify(value)), bytes)
    const saved = await saveOrder(value, digest)
    select(saved.key)
  }

  return (
    <>
      <StudioHeading
        title={view === 'project' ? 'License your mix' : view === 'mix' ? 'Prepare delivery' :
          view === 'review' ? 'Review payment' : 'Orders and checkout'}
        actions={import.meta.env.STEMPROOF_SITE && (
          <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#projects">Back to projects</a>
        )}
      />
      {trust.managed && (
        <div className="fc-band fc-band-tight">
          <Provenance managed={trust.managed} />
        </div>
      )}
      <div className="fc-band fc-band-tight workspace-bar">
        <div className="fc-segmented" role="group" aria-label="Workspace view">
          <button
            type="button"
            aria-pressed={view === 'history'}
            onClick={() => {
              setSelected(undefined)
              setView('history')
            }}
          >
            Orders
          </button>
          <button
            type="button"
            aria-pressed={view === 'project'}
            onClick={() => {
              if (view !== 'project') setSelected(undefined)
              setView('project')
            }}
          >
            {selected && view === 'project' ? 'Current project' : 'New project'}
          </button>
          {order && order.key === key && order.profile === policy.epoch && (
            <button type="button" aria-pressed={view === 'review'} onClick={() => setView('review')}>
              Active checkout
            </button>
          )}
          {mixKey && mixKey === key && (
            <button type="button" aria-pressed={view === 'mix'} onClick={() => setView('mix')}>
              Mix
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge tone="info">{policy.epoch}</StatusBadge>
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            onClick={() => setShowReviewDetails(true)}
          >
            <IconInfo size={13} />
            <span>Review details</span>
          </button>
        </div>

        <Dialog.Root open={showReviewDetails} onOpenChange={setShowReviewDetails}>
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector" aria-label="Review details">
              <div className="sp-modal-head">
                <div>
                  <Dialog.Title>Review details</Dialog.Title>
                  <Dialog.Description>
                    Active workspace policy and ledger range.
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                    <IconX size={15} />
                  </button>
                </Dialog.Close>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <StatusBadge tone="info">{policy.epoch}</StatusBadge>
                <span className="sp-mono text-xs text-[var(--alpha-72)]">
                  Ledgers {policy.firstLedger}–{policy.lastLedger} · {policy.signers.length} signers
                </span>
              </div>
              {!trust.managed && (
                <div className="mt-4">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() =>
                      downloadReview('team.spteam', 'application/octet-stream', reviewKit(bytes, validators))
                    }
                  >
                    Download review kit
                  </button>
                  <p className="sp-field-hint mt-2">
                    Confirm both files independently before sharing. This kit does not include the issuer signature.
                  </p>
                </div>
              )}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>

      {error && (
        <div className="fc-band fc-band-tight">
          <p role="alert" className="sp-alert sp-alert-fail">
            {error}
          </p>
        </div>
      )}

      {(view === 'review' || view === 'mix') && (
        <div className="fc-band fc-band-tight">
          <Progress step={view === 'mix' ? 5 : 4} />
        </div>
      )}
      {view === 'history' && <OrderHistory policy={policy} client={collector} onSelect={select} />}

      {view === 'project' && (
        <ProjectForm automatic={trust.managed?.packet.payload.enrollment==='account'} confirmedBrief={trust.managed?.packet.payload.brief} key={policy.policyId} policy={policy} entry={selected} onOrder={save} />
      )}

      {view === 'mix' && order?.key === key && order.profile === policy.epoch && (
        <PurchasedStudio key={key} order={order} trust={trust} edition={target?.key === key ? target.edition : undefined} />
      )}
      {view === 'review' && order && order.key === key && order.profile === policy.epoch && (
        <>
          <CheckoutReview key={key} order={order} policy={policy} client={collector} />
          {order.txHash && (
            <ReceiptPanel
              key={key + order.txHash}
              order={order}
              policy={bytes}
              validators={validators}
              client={collector}
              onContinue={() => {
                setMixKey(key)
                setView('mix')
                window.scrollTo(0, 0)
              }}
            />
          )}
        </>
      )}
    </>
  )
}

function Examples({ start }: { start: () => void }) {
  const [selected, setSelected] = useState(0)
  const item = orders[selected]!
  const total = formatXlm(totalStroops(item.purchase.items.map((x) => x.price)))
  return (
    <section aria-label="Historical testnet purchases">
      <DemoStart />

      <div className="fc-band">
        <div className="sp-section-nav mb-4">
          <div className="fc-segmented" role="group" aria-label="Example campaigns">
            {orders.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={selected === i}
                onClick={() => setSelected(i)}
              >
                Campaign {i ? 'B' : 'A'}
              </button>
            ))}
          </div>
          <span className="sp-field-hint">Drums / Bass / Keys · {total} XLM</span>
        </div>

        <div className="sp-card example-card">
          <div className="example-summary">
            <div className="example-summary-left">
              <span className="master-art" aria-hidden="true">
                {selected ? 'B' : 'A'}
              </span>
              <div className="example-heading">
                <strong>Campaign {selected ? 'B' : 'A'}</strong>
                <span className="example-sub">Drums / Bass / Keys</span>
              </div>
            </div>
            <strong className="sp-mono example-total">{total} XLM</strong>
          </div>

          <div className="example-body mt-4">
            <div className="overflow-x-auto">
              <table className="sp-table">
                <thead>
                  <tr>
                    <th>Part</th>
                    <th>Payee</th>
                    <th className="col-num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {item.purchase.items.map((row) => (
                    <tr key={row.slot}>
                      <td>
                        <strong>{['Drums', 'Bass', 'Keys'][row.slot]}</strong>
                      </td>
                      <td>
                        <code className="sp-mono text-xs">{row.payee}</code>
                      </td>
                      <td className="sp-mono col-num">{formatXlm(row.price)} XLM</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <dl className="kv-grid mt-3 pt-3 border-t border-[var(--border-faint)]">
              <dt>Order</dt>
              <dd>
                <Fingerprint label="Order ID" value={item.purchase.orderId} />
              </dd>
              <dt>Checkout contract</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <Fingerprint label="Checkout contract" value={item.purchase.checkout} />
                {import.meta.env.STEMPROOF_SITE && (
                  <a
                    className="sp-explorer-link"
                    href={testnetContractUrl(item.purchase.checkout)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Stellar Lab <IconExternalLink size={12} />
                  </a>
                )}
              </dd>
              <dt>Transaction</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <Fingerprint label="Transaction hash" value={item.transactionHash} />
                {import.meta.env.STEMPROOF_SITE && (
                  <a
                    className="sp-explorer-link"
                    href={testnetTxUrl(item.transactionHash)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Stellar Expert <IconExternalLink size={12} />
                  </a>
                )}
              </dd>
            </dl>
            {import.meta.env.STEMPROOF_SITE && (
              <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-[var(--border-faint)]">
                {item.purchase.items.map((row) => (
                  <a
                    key={row.slot}
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    href={testnetAccountUrl(row.payee)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Inspect {['Drums', 'Bass', 'Keys'][row.slot]} payee</span>
                    <IconExternalLink size={12} />
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {isLiveSite() ? <a className="sp-link-btn" href="#projects">Open Projects</a> : <LiveOrder start={start} />}
    </section>
  )
}

const modes = [
  'Workspace',
  'Contributor desk',
  'reviewer',
  'invited',
  'Testnet examples',
  'app',
  'projects',
  'payments',
  'new',
  'templates',
  'templates/musician',
  'templates/client',
  'editor',
  'team',
  'settings',
  'settings/keys',
] as const
type Mode = (typeof modes)[number]

const pageNames: Record<Mode, string> = {
  Workspace: 'Project',
  'Contributor desk': 'Requests',
  reviewer: 'Reviewer',
  invited: 'Invitation',
  'Testnet examples': 'Examples',
  app: 'Home',
  projects: 'Projects',
  payments: 'Payment history',
  new: 'New project',
  templates: 'Library',
  'templates/musician': 'Library',
  'templates/client': 'Library',
  editor: 'Editor',
  team: 'Team',
  settings: 'Settings',
  'settings/keys': 'Settings',
}

function modeFromHash(): Mode {
  if (typeof window === 'undefined') return 'Workspace'
  const h = window.location.hash
  if (isLiveSite() && (h === '#reviewer' || h === '#settings/keys')) return 'settings'
  if (teamSection(h) || h.startsWith('#join/')) return 'team'
  const page = modes.find((m) => h === '#' + m)
  if (page) return page
  if (h === '#contributor') return 'Contributor desk'
  if (h === '#examples') return 'Testnet examples'
  return 'Workspace'
}

export function App({
  collaboration: provided,
  homeTarget,
  verifyTarget,
}: {
  collaboration?: boolean | undefined
  homeTarget?: string | undefined
  verifyTarget?: string | undefined
} = {}) {
  const account = useAccount()
  const collaboration = useCollaboration(provided)
  const [route, setMode] = useState<Mode>(modeFromHash)
  const [invitation, receive] = useState<File>()
  const [entry, resume] = useState<Entry>()
  const [target, setTarget] = useState<OrderTarget>()
  const [interrupted, setInterrupted] = useState(false)
  const [pilot, setPilot] = useState(false)
  const [trust, setTrust] = useState<TrustBundle>()
  useEffect(() => {
    if (!trust?.managed) return
    const managed = trust.managed
    const expires = managed.packet.payload.expires
    const controller = new AbortController()
    const refresh = async () => {
      const ok = await stillCurrent(managed, controller.signal).catch(() => false)
      if (!ok && !controller.signal.aborted) {
        setInterrupted(true)
        setTrust(undefined)
      }
    }
    const check = setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    const timer = setInterval(() => {
      if (Date.now() >= expires) {
        setInterrupted(true)
        setTrust(undefined)
      }
    }, 1000)
    return () => {
      controller.abort()
      clearInterval(timer)
      clearInterval(check)
      window.removeEventListener('focus', refresh)
    }
  }, [trust])

  // Bare web bookmarks have no selected campaign. Keep scoped invitations and
  // the standalone enrollment tool on their original paths.
  const mode = route === 'Workspace' && homeTarget && !projectScope() &&
    !entry && !target && !pilot && !trust && !interrupted ? 'projects' : route

  const resolvedHome = homeTarget ?? (import.meta.env.STEMPROOF_SITE ? homeHref : undefined)
  const resolvedVerify = verifyTarget ?? homeHref + '#verify'

  useEffect(() => {
    const sync = () => {
      // Keep the current desk visible while the home transition closes over it.
      if (homeTarget && (location.hash === homeTarget || !location.hash)) return
      window.scrollTo(0, 0)
      setPilot(false)
      setMode(modeFromHash())
      if (modeFromHash() !== 'Workspace') {
        resume(undefined)
        setTarget(undefined)
        setInterrupted(false)
        setTrust((t) => (t?.managed ? undefined : t))
      }
      if (modeFromHash() !== 'Contributor desk') receive(undefined)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [homeTarget])

  function selectMode(next: Mode) {
    setPilot(false)
    setMode(next)
    const hash =
      next === 'Contributor desk' ? '#contributor' : next === 'Testnet examples' ? '#examples' : '#workspace'
    if (window.location.hash !== hash) {
      history.replaceState(null, '', hash)
    }
  }

  const groups: NavGroup[] = []
  if (import.meta.env.STEMPROOF_SITE) {
    groups.push({
      title: 'Verify',
      items: [
        {
          id: 'verify',
          label: 'Verify WAV',
          icon: <IconShieldCheck />,
          active: false,
          href: resolvedVerify,
        },
      ],
    })
  }
  groups.push({
    title: 'Studio',
    items: [
      {
        id: 'workspace',
        label: 'Workspace',
        icon: <IconFolder />,
        active: mode === 'Workspace',
        onClick: () => selectMode('Workspace'),
      },
      {
        id: 'contributor',
        label: 'Contributor',
        icon: <IconKey />,
        active: mode === 'Contributor desk',
        onClick: () => selectMode('Contributor desk'),
      },
      {
        id: 'examples',
        label: 'Examples',
        icon: <IconLayers />,
        active: mode === 'Testnet examples',
        onClick: () => selectMode('Testnet examples'),
      },
    ],
  })

  const mixedAccess = Boolean(account.id) && (mode === 'app' || mode === 'projects')
  const sidebarFooter = (
    <div className="fc-side-status">
      <div className="flex items-center justify-between gap-2">
        <span className="mode-pill">
          {mixedAccess
            ? 'Local drafts'
            : mode === 'team' && collaboration
              ? 'Workspace'
              : mode === 'Workspace' ? 'Live testnet' : 'Local files'}
        </span>
      </div>
      {trust ? (
        <>
          <div className="text-xs text-[var(--alpha-72)] truncate">
            {homeTarget ? 'Review files loaded' : trust.policy.epoch}
          </div>
          <button
            type="button"
            className="fc-btn fc-btn-dark fc-btn-sm w-full"
            onClick={() => {
              setTrust(undefined)
              selectMode('Workspace')
            }}
          >
            Change trust files
          </button>
        </>
      ) : (
        <span className="sp-field-hint">
          {mode === 'Workspace'
            ? 'No policy loaded'
            : mode === 'team' && collaboration
              ? 'Invitation access'
              : 'On this device'}
        </span>
      )}
    </div>
  )

  const needsAccount =
    mode !== 'templates/musician' &&
    mode !== 'templates/client' &&
    mode !== 'settings' &&
    mode !== 'settings/keys' &&
    mode !== 'reviewer' &&
    mode !== 'editor' &&
    mode !== 'Testnet examples'

  return (
    <WalletProvider>
    <AppShell
      className="studio-app"
      homeHref={resolvedHome}
      groups={
        homeTarget
          ? navigation(
              mode === 'Workspace'
                ? entry
                  ? 'projects'
                  : 'workspace'
                : mode === 'Contributor desk'
                  ? 'contributor'
                  : mode === 'Testnet examples'
                    ? 'examples'
                    : mode === 'new' || mode === 'payments'
                      ? 'projects'
                      : mode,
                collaboration,
                account.invitations.length,
            )
          : groups
      }
      sidebarFooter={sidebarFooter}
      sidebarFooterCollapsed={
        <div
          className="fc-rail-badge"
          title={
            trust
              ? trust.policy.epoch
              : mode === 'Workspace'
                ? 'Live testnet · No policy loaded'
                : 'Local files'
          }
        >
          <span className="fc-rail-dot" />
        </div>
      }
      headerLeft={
        <div className="flex items-center gap-2">
          {!homeTarget ? (
            <h1 className="fc-topbar-title">Licensing studio</h1>
          ) : (
            <span className="fc-topbar-title">
              {mode === 'Workspace' && entry ? 'Project' : pageNames[mode]}
            </span>
          )}
          {!mixedAccess && (
            <span className="header-mode-tag">
              {mode === 'team'
                ? collaboration
                  ? 'Shared'
                  : 'Local'
                : mode === 'Workspace' && trust && !homeTarget
                  ? trust.policy.epoch
                  : mode === 'Workspace'
                    ? 'Testnet'
                    : 'Local'}
            </span>
          )}
        </div>
      }
      headerRight={
        isLiveSite() ? (
          <>
            <WalletTopbarButton />
            <AccountMenu available={!!collaboration} />
          </>
        ) : undefined
      }
    >
      <Sharing key={mode} collaboration={collaboration}>
        <main className="fc-frame">
          {needsAccount && !account.checked ? (
            <section className="room">
              <p role="status" className="room-note">
                {mode === 'team' ? 'Opening team…' : 'Opening your workspace…'}
              </p>
            </section>
          ) : mode === 'app' || mode === 'projects' || mode === 'payments' || mode === 'templates' || mode === 'new' ? (
            <Library
              selectOrder={(key, edition) => setTarget({key, edition})}
              key={mode}
              mode={mode}
              trust={trust}
              recover={(bundle) => {
                setTrust(bundle)
                location.hash = 'workspace'
              }}
              resume={(value, bundle) => {
                resume(value)
                const scope = projectScope()
                const team = bundle ?? trust
                const managed = team?.managed?.packet.payload
                const matchesScope = !scope || (scope.project === managed?.project && scope.space === managed.space)
                const matchesDraft = value.key.startsWith('local/') || (team && value.key.startsWith(
                  [team.policy.epoch, team.policy.checkout, team.policy.policyId, ''].join('/'),
                ))
                setTrust(matchesScope && matchesDraft ? team : undefined)
                location.hash = 'workspace'
              }}
            />
          ) : mode === 'templates/musician' || mode === 'templates/client' ? (
            <Handoff key={mode} kind={mode === 'templates/client' ? 'client' : 'musician'} />
          ) : mode === 'reviewer' ? (
            <Reviewer />
          ) : mode === 'invited' ? (
            isLiveSite() ? <PayoutConnection invited instrument={account.instrument} /> : <Contributor invited instrument={account.instrument} />
          ) : mode === 'editor' ? (
            <WalletRecutPanel
              active
              onLoadExample={
                import.meta.env.STEMPROOF_SITE
                  ? async (signal) => {
                      const specs = [
                        ['wav', 'masters/a.wav', 'a.wav', 'audio/wav'],
                        ['brief', 'briefs/a.json', 'a.json', 'application/json'],
                        ['policy', 'trust/policy.json', 'policy.json', 'application/json'],
                        ['validators', 'trust/validators.toml', 'validators.toml', 'application/toml'],
                      ] as const
                      const loaded = await Promise.all(
                        specs.map(async ([key, path, name, type]) => {
                          const item = await checkedFile(path, signal)
                          return [key, new File([item.file], name, { type })] as const
                        }),
                      )
                      return Object.fromEntries(loaded)
                    }
                  : undefined
              }
            />
          ) : mode === 'settings' || mode === 'settings/keys' ? (
            <Settings keysOpen={mode === 'settings/keys'} connected={!!collaboration} />
          ) : mode === 'team' ? (
            <Suspense
              fallback={
                <section className="room">
                  <p role="status" className="room-note">
                    Opening team…
                  </p>
                </section>
              }
            >
              <Team
                onReview={(file) => {
                  if (modeFromHash() !== 'team') return
                  receive(file)
                  location.hash = 'contributor'
                }}
              />
            </Suspense>
          ) : mode === 'Testnet examples' ? (
            <Examples start={() => {
              resume(undefined)
              setTrust(undefined)
              selectMode('Workspace')
              setPilot(true)
              window.scrollTo(0, 0)
            }} />
          ) : mode === 'Contributor desk' ? (
            isLiveSite() ? <PayoutConnection invitation={invitation} /> : <Contributor invitation={invitation} />
          ) : trust ? (
            <Workspace target={target} trust={trust} entry={entry} />
          ) : pilot ? (
            <PilotSetup onOpen={setTrust} />
          ) : (
            <>
              {interrupted && <p role="alert" className="sp-alert sp-alert-warn">Checkout paused. Project access or policy validity could not be confirmed. Recheck the project below before continuing.</p>}
              {target && (
                <StudioHeading title={target.edition ? 'Review delivery' : 'Review payment'}
                  actions={<a className="fc-btn fc-btn-secondary fc-btn-sm" href="#payments">Payment history</a>}>
                  <p>Confirm the original team before opening this order.</p>
                </StudioHeading>
              )}
              {entry && (
                <div className="fc-band">
                  {!entry.status && <Progress step={2} />}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2>{entry.data.title || 'Untitled campaign'}</h2>
                      <p className="section-lead m-0">
                        {entry.status ? 'Confirm the original team to review payment and delivery.' : entry.data.setupOnly
                          ? `${entry.data.digests.filter(Boolean).length}/3 recordings saved. Confirm who can sign and receive payments before requesting quotes.`
                          : 'Confirm your team to review responses and collect approvals.'}
                      </p>
                    </div>
                    <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#projects">
                      Back to projects
                    </a>
                  </div>
                </div>
              )}
              <TrustSetup
                guided={!!entry || !!target}
                chooseProject={!!account.id && !!(entry || target)}
                onOpen={(t) => {
                  if (
                    entry &&
                    !entry.key.startsWith('local/') &&
                    !entry.key.startsWith(
                      [t.policy.epoch, t.policy.checkout, t.policy.policyId, ''].join('/'),
                    )
                  )
                    throw Error('This project needs its original workspace policy.')
                  setTrust(t)
                }}
              />
            </>
          )}
        </main>
      </Sharing>
    </AppShell>
    </WalletProvider>
  )
}

function WalletRecutPanel(props: React.ComponentProps<typeof RecutPanel>) {
  const { wallet, openModal } = useWallet()
  return <RecutPanel {...props} signWithWallet={async (editor, digest) => {
    if (wallet) return signWalletEdition(wallet, editor, digest)
    openModal({ autoClose: true })
    return undefined
  }} />
}
