import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import {
  AppShell,
  Dialog,
  IconAlert,
  IconWallet,
  PageSkeleton,
  SoundField,
  navigation,
  type PageSkeletonVariant,
} from '@stemproof/ui'
import { useWallet, WalletBar } from '../wallet/WalletContext'
import { flushWorkspace, registerUpload } from './flush'
import type { Session } from './accountSync'
import './account.css'

type Resolution = 'local' | 'remote'
type Offer = { summary: string; answer(copy: boolean): void }

function routeMetaFromHash(hash: string): { nav: string; skeleton: PageSkeletonVariant } {
  const clean = (hash.split('?')[0] ?? hash).toLowerCase()
  if (clean === '#campaigns') return { nav: 'campaigns', skeleton: 'projects' }
  if (clean === '#projects') return { nav: 'projects', skeleton: 'projects' }
  if (clean === '#library') return { nav: 'library', skeleton: 'panel' }
  if (clean === '#marketplace') return { nav: 'marketplace', skeleton: 'projects' }
  if (clean === '#publish') return { nav: 'publish', skeleton: 'workspace' }
  if (clean === '#dashboard') return { nav: 'dashboard', skeleton: 'panel' }
  if (clean === '#editor') return { nav: 'studio', skeleton: 'workspace' }
  return { nav: 'studio', skeleton: 'workspace' }
}

export function AccountProvider({ children }: { children: (scope: string, status: ReactNode, compact?: boolean, supervisor?: Session['supervisor'], agentPay?: Session['agentPay']) => ReactNode }) {
  const { wallet, disconnect, busy } = useWallet()
  const [route, setRoute] = useState(location.hash)
  const [session, setSession] = useState<Session>()
  const [status, report] = useState('')
  const [failed, fail] = useState(false)
  const [conflict, choose] = useState(false)
  const [offer, show] = useState<Offer>()
  const [attempt, retry] = useState<{ resolve?: Resolution; wallet?: typeof wallet }>({})
  useLayoutEffect(() => session && registerUpload(session.save), [session])
  useEffect(() => {
    const change = () => setRoute(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const hosted = location.protocol !== 'file:'
  const routeMeta = routeMetaFromHash(route)

  useLayoutEffect(() => {
    setSession(undefined)
    show(undefined)
    report('')
    fail(false)
    choose(false)
    if (!hosted || !wallet) return
    const controller = new AbortController()
    const { signal } = controller
    let active: Session | undefined
    function ask(summary: string) {
      return new Promise<boolean>((resolve, reject) => {
        signal.throwIfAborted()
        const cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
        show({ summary, answer(copy) {
          signal.removeEventListener('abort', cancel)
          show(undefined)
          resolve(copy)
        } })
      })
    }
    const reconnect = () => {
      void flushWorkspace().then(() => {
        if (!signal.aborted) retry({})
      }).catch(() => {
        if (!signal.aborted) report('Local edits could not be saved. Check browser storage before reconnecting.')
      })
    }
    async function start() {
      if (!wallet) return
      if (!navigator.onLine) {
        window.addEventListener('online', reconnect, { once: true })
        report('Offline · guest workspace')
        return
      }
      report('Opening your workspace…')
      try {
        const { openAccount, chooseCopy, message } = await import('./accountSync')
        signal.throwIfAborted()
        active = await openAccount(wallet, { ask, ...(attempt.wallet === wallet && attempt.resolve ? { resolve: attempt.resolve } : {}) }, value => {
          if (!signal.aborted) report(value)
        }, signal).catch(error => {
          if (!signal.aborted) choose(message(error) === chooseCopy)
          throw error
        })
        if (signal.aborted) { active.stop(); return }
        setSession(active)
      } catch (error) {
        if (signal.aborted) return
        report(error instanceof Error ? error.message : 'Unable to open this account.')
        fail(true)
        window.addEventListener('online', reconnect, { once: true })
      }
    }
    void start()
    return () => {
      window.removeEventListener('online', reconnect)
      controller.abort()
      active?.stop()
    }
  }, [wallet, hosted, attempt])

  if (!hosted || (!wallet && !session)) return children('guest', null)
  if (!session && (!navigator.onLine || status === 'Offline · guest workspace' || status.startsWith('Local edits'))) {
    // WalletBar already displays the offline state. Preserve all of the guest editor's height.
    return children('guest', status.startsWith('Local edits') ? <p role="alert">{status}</p> : null)
  }
  if (session && wallet?.account === session.owner) {
    const retryable = !['Saved to account', 'Saving…'].includes(status) && !status.startsWith('Offline')
    return children(session.owner, <div className="sg-sync-status">
      <span role="status">{status}</span>
      {retryable && <button className="fc-btn fc-btn-secondary fc-btn-sm" onClick={session.save}>Retry</button>}
    </div>, !retryable && !status.startsWith('Offline'), session.supervisor, session.agentPay)
  }

  return <AppShell className="studio-app" homeHref="#home" groups={navigation(routeMeta.nav)}
    headerLeft={<span className="fc-topbar-title">Stellar Testnet</span>} headerRight={<WalletBar />}>
    <main className="fc-frame sg">
      {!failed && !conflict ? (
        <PageSkeleton variant={routeMeta.skeleton} label={status || 'Opening your workspace…'} />
      ) : (
        <section className="sg-account-stage" aria-label={conflict ? 'Resolve workspace sync conflict' : 'Workspace sync paused'}>
          <div className="sg-account-card">
            <div className="sg-account-visual">
              <SoundField scene="keys" />
              {wallet && (
                <div className="sg-account-chip">
                  <IconWallet size={14} />
                  <span>{wallet.account.slice(0, 6)}…{wallet.account.slice(-4)}</span>
                </div>
              )}
            </div>
            <div className="sg-account-body">
              <span className={'sg-account-badge ' + (conflict ? 'is-conflict' : 'is-failed')}>
                <IconAlert size={14} />
                <span>{conflict ? 'Sync conflict' : 'Sync paused'}</span>
              </span>
              <h1>{conflict ? 'Choose which copy to keep' : 'Could not open account workspace'}</h1>
              <p className={'sg-account-alert' + (conflict ? ' is-conflict' : '')} role="alert">{status}</p>
              {conflict ? (
                <>
                  <div className="sg-account-choices">
                    <div className="sg-account-choice">
                      <p>Keep the projects, versions and favorites saved in your account.</p>
                      <button className="fc-btn fc-btn-secondary" onClick={() => retry({ wallet, resolve: 'remote' })}>Replace device copy</button>
                    </div>
                    <div className="sg-account-choice">
                      <p>Upload the projects, versions and favorites currently on this device.</p>
                      <button className="fc-btn fc-btn-secondary" onClick={() => retry({ wallet, resolve: 'local' })}>Replace account copy</button>
                    </div>
                  </div>
                  <div className="sg-account-exit">
                    <button className="fc-btn fc-btn-ghost" disabled={busy} onClick={() => void disconnect()}>Return to local projects</button>
                  </div>
                </>
              ) : (
                <div className="sg-account-actions">
                  <button className="fc-btn fc-btn-primary" onClick={() => retry({})}>Retry</button>
                  <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={() => void disconnect()}>Return to local projects</button>
                </div>
              )}
              <p className="sg-account-hint">Disconnect to return to your local projects.</p>
            </div>
          </div>
        </section>
      )}
      {offer && <Dialog.Root open onOpenChange={open => { if (!open) offer.answer(false) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector action-dialog">
            <Dialog.Title>Copy local work to this wallet?</Dialog.Title>
            <Dialog.Description>This browser has {offer.summary}. Only copy work you have permission to upload.
              The originals will stay on this device.</Dialog.Description>
            <div className="sg-import-wallet">
              <IconWallet size={14} />
              <span>{wallet?.account.slice(0, 8)}…{wallet?.account.slice(-6)}</span>
            </div>
            <div className="sg-import-actions">
              <button className="fc-btn fc-btn-secondary" onClick={() => offer.answer(false)}>Keep local</button>
              <button className="fc-btn fc-btn-primary" onClick={() => offer.answer(true)}>Copy to account</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>}
    </main>
  </AppShell>
}
