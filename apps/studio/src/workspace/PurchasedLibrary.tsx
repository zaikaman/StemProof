import '../arrangement.css'
import './library.css'
import { liveQuery } from 'dexie'
import { history, type Saved } from '../catalog/arrangement'
import { Orders } from '../catalog/MixLicense'
import { lazy, Suspense, useContext, useEffect, useState } from 'react'
import { Context } from '../supervisor/state'
const AgentLibrary = lazy(() => import('./AgentLibrary'))
import { IconWallet, Pagination, rootHref, SoundField, StudioHeading, usePagination } from '@stemproof/ui'
import { RecoveryGuide, useWallet } from '../wallet/WalletContext'

const groups = ['Licensed', 'Processing', 'Unsuccessful'] as const

function group(order: Saved): typeof groups[number] {
  if (order.state === 'failed') return 'Unsuccessful'
  return order.state === 'settled' && order.proof ? 'Licensed' : 'Processing'
}

function LibraryGroup({
  name,
  rows,
  resetKey,
}: {
  name: typeof groups[number]
  rows: Saved[]
  resetKey: string
}) {
  const paged = usePagination(rows, { defaultPageSize: 8, resetKey: `${name}|${resetKey}` })
  if (!rows.length) return null
  return (
    <section aria-label={name} className="lib-section" data-group={name.toLowerCase()}>
      <div className="sg-form library-group">
        <div className="lib-group-head">
          <span className="lib-group-dot" aria-hidden="true" />
          <h2>{name}</h2>
          <span className="lib-group-count">{rows.length}</span>
        </div>
        {name === 'Processing' && <p>Check pending payments before paying again. Confirmed payments count while evidence is collected.</p>}
        {name === 'Unsuccessful' && <p>No license was issued. Review the transaction and reopen your mix in Studio to start a new checkout.</p>}
      </div>
      <div className="sp-card pw-license lib-list">
        <Orders
          orders={paged.items}
          renew={row => { location.hash = '#studio?orders=' + row.txHash + '&renew=1' }}
          check={row => { location.hash = '#studio?orders=' + row.txHash + '&open=1' }}
        />
        <Pagination
          page={paged.page}
          pageSize={paged.pageSize}
          totalItems={paged.totalItems}
          onPageChange={paged.setPage}
          pageSizeOptions={[8, 16, 32]}
          onPageSizeChange={paged.setPageSize}
          label={`${name} licenses pagination`}
          itemLabel={['order', 'orders']}
        />
      </div>
    </section>
  )
}

export default function PurchasedLibrary({ backups, account }: { backups: boolean; account: string | undefined }) {
  const { setPickerOpen } = useWallet()
  const agentPay = useContext(Context)?.agentPay
  const [agentCount, setAgentCount] = useState<number>()
  const [query, search] = useState('')
  const [selectedGroup, setSelectedGroup] = useState<'All' | typeof groups[number]>('All')
  const [mixes, setMixes] = useState<Saved[]>([])
  useEffect(() => {
    if (!account) return
    const subscription = liveQuery(() => history(account)).subscribe({
      next: setMixes, error: () => fail('Could not open Studio orders.'),
    })
    return () => subscription.unsubscribe()
  }, [account])
  const [error, fail] = useState('')
  const term = query.trim().toLowerCase()
  const local = mixes.filter(m => m.account === account)
  const count = local.filter(m => m.state === 'settled').length
  const hasOrders = local.length > 0
  const found = local.filter(m => !term || [m.brief.label, m.txHash, ...(m.titles ?? []), ...(m.artists ?? [])]
    .some(value => value.toLowerCase().includes(term)))
  const visible = found.filter(m => m.state === 'settled').length
  const groupCounts = new Map<typeof groups[number], number>()
  for (const name of groups) groupCounts.set(name, local.filter(m => group(m) === name).length)
  const activeGroups = groups.filter(name => (groupCounts.get(name) ?? 0) > 0)
  const effectiveGroup = selectedGroup !== 'All' && !activeGroups.includes(selectedGroup) ? 'All' : selectedGroup
  const visibleGroups = effectiveGroup === 'All' ? groups : [effectiveGroup]
  const recoveryLink = account && (
    <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio?orders">Studio orders &amp; recovery</a>
  )
  const headerActions = (
    <div className="library-recovery-tools" key={account ?? 'guest'}>
      <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library?recovery">Backups and recovery</a>
      {recoveryLink}
    </div>
  )
  if (backups) return <>
    <StudioHeading title="Backups and recovery" actions={<a className="fc-btn fc-btn-secondary fc-btn-sm" href="#library">Back to library</a>}>
      <p>Keep the paying wallet, recovery file and passphrase accessible. No StemProof file restores a wallet key.</p>
    </StudioHeading>
    <section className="fc-band sg-form recovery-files">
      <div className="lib-recovery-grid">
        <article className="lib-recovery-card" data-tone="warn">
          <h2>Wallet access</h2>
          <p>Only the paying wallet can sign and unlock protected recordings. Disconnecting keeps the Testnet key in this browser. Replacing the key or clearing site data permanently loses that session. An external wallet can reconnect on another device.</p>
        </article>
        <article className="lib-recovery-card">
          <h2>Restore a purchase</h2>
          <p><span className="lib-ext-chip">.sporder</span> One Studio order. Recheck the payment after importing. You need the backup passphrase and the original wallet for delivery.</p>
          <div className="lib-recovery-card-actions">
            {recoveryLink || (
              <button className="fc-btn fc-btn-primary fc-btn-sm" onClick={() => setPickerOpen(true)}>
                Connect paying wallet
              </button>
            )}
          </div>
        </article>
        <article className="lib-recovery-card">
          <h2>Restore a mix</h2>
          <p><span className="lib-ext-chip">.spmix</span> One arrangement with private recordings and catalog previews. Save each version separately. Client fields, review links, licenses and project history stay separate.</p>
          <div className="lib-recovery-card-actions">
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href="#studio?projects">Open Studio project files</a>
          </div>
        </article>
        <article className="lib-recovery-card">
          <h2>Verify without the wallet</h2>
          <p><span className="lib-ext-chip">.stpf</span> Private evidence (including redacted ZK proofs) for the matching WAV. Keep both files together.</p>
          <p><span className="lib-ext-chip">.stemproof-pq</span> ML-DSA-44 post-quantum key references paired with v4 receipts.</p>
          <p><span className="lib-ext-chip">.spview</span> View-key reference for confidential receipts.</p>
          <p><span className="lib-ext-chip">.spteam</span> Review policy and validators. Confirm them independently and supply the intended campaign’s <strong>brief.json</strong>.</p>
          <div className="lib-recovery-card-actions">
            <a className="fc-btn fc-btn-secondary fc-btn-sm" href={rootHref('#verify')}>Open verifier</a>
          </div>
        </article>
      </div>
    </section>
  </>
  return <>
    <StudioHeading title="Purchased library" actions={headerActions}>
      <p>{account ? 'Keep an independent recovery file for your purchases.' : 'Track license dates and download your masters.'}</p>
    </StudioHeading>
    {error && <p className="fc-band" role="alert">{error}</p>}
    {account && agentPay && <Suspense fallback={<p role="status">Opening purchases…</p>}>
      <AgentLibrary key={account} wallet={account} fetcher={agentPay} onCount={setAgentCount}/>
    </Suspense>}
    {!hasOrders && (!agentPay || !account || agentCount === 0) && <section className="sp-card studio-start">
      <SoundField scene="review" />
      <div className="sg-form">
        <h2>{account ? 'No settled licenses yet' : 'Find your licensed mixes'}</h2>
        <p>{account ? 'Choose recordings in Studio and license a mix. Your receipt and WAV will be available here.'
          : 'Use the wallet and browser you paid with. Your private license terms and WAV export stay in that browser.'}</p>
        <div className="sg-row">
          {!account && location.protocol !== 'file:' &&
            <button className="fc-btn fc-btn-primary" onClick={() => setPickerOpen(true)}><IconWallet />Choose wallet</button>}
          <a className={account ? 'fc-btn fc-btn-primary' : 'fc-btn fc-btn-secondary'} href="#studio">Open studio</a>
        </div>
      </div>
    </section>}
    {hasOrders && <div className="fc-band library-bar">
      <div className="library-tools">
        <div className="library-search-wrap">
          <svg
            className="library-search-icon"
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
          <input type="search" className="sp-input" placeholder="Search campaign, client, recording or artist"
            aria-label="Search licenses" value={query} onChange={e => search(e.target.value)} />
        </div>
        {term && <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => search('')}>Clear search</button>}
        <span role="status" className="library-count">{term && visible + ' of '}{count} {count === 1 ? 'license' : 'licenses'}</span>
      </div>
      {activeGroups.length > 1 && (
        <div className="fc-segmented" role="group" aria-label="Filter by status">
          <button
            type="button"
            aria-pressed={effectiveGroup === 'All'}
            onClick={() => setSelectedGroup('All')}
          >
            All ({local.length})
          </button>
          {activeGroups.map(name => (
            <button
              key={name}
              type="button"
              aria-pressed={effectiveGroup === name}
              onClick={() => setSelectedGroup(name)}
            >
              {name} ({groupCounts.get(name) ?? 0})
            </button>
          ))}
        </div>
      )}
    </div>}
    {term && !found.length && <p className="fc-band lib-empty-search" role="status">No orders match your search.</p>}
    {visibleGroups.map(name => (
      <LibraryGroup
        key={name}
        name={name}
        rows={found.filter(m => group(m) === name)}
        resetKey={`${account ?? ''}|${term}|${effectiveGroup}`}
      />
    ))}
    <aside className="lib-recovery-strip" aria-label="Recovery guide">
      <RecoveryGuide />
    </aside>
  </>
}
