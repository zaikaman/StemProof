import { useLayoutEffect, useState, type ReactNode } from 'react'
import { AppShell, Dialog, navigation } from '@stemproof/ui'
import { useWallet, WalletBar } from '../wallet/WalletContext'
import { flushWorkspace, registerUpload } from './flush'
import type { Session } from './accountSync'

type Resolution = 'local' | 'remote'
type Offer = { summary: string; answer(copy: boolean): void }

export function AccountProvider({ children }: { children: (scope: string, status: ReactNode, compact?: boolean) => ReactNode }) {
  const { wallet } = useWallet()
  const [session, setSession] = useState<Session>()
  const [status, report] = useState('')
  const [failed, fail] = useState(false)
  const [conflict, choose] = useState(false)
  const [offer, show] = useState<Offer>()
  const [attempt, retry] = useState<{ resolve?: Resolution; wallet?: typeof wallet }>({})
  useLayoutEffect(() => session && registerUpload(session.save), [session])
  const hosted = location.protocol !== 'file:'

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
    </div>, !retryable && !status.startsWith('Offline'))
  }

  return <AppShell className="studio-app" homeHref="#home" groups={navigation('projects')}
    headerLeft={<span className="fc-topbar-title">Stellar Testnet</span>} headerRight={<WalletBar />}>
    <main className="fc-frame sg">
      <section className="fc-band sg-sync-status">
        <p role={failed ? 'alert' : 'status'}>{status}</p>
        {conflict ? <>
          <button className="fc-btn fc-btn-secondary" onClick={() => retry({ wallet, resolve: 'remote' })}>Replace device copy</button>
          <button className="fc-btn fc-btn-secondary" onClick={() => retry({ wallet, resolve: 'local' })}>Replace account copy</button>
        </> : failed && <button className="fc-btn fc-btn-primary" onClick={() => retry({})}>Retry</button>}
        {failed && <p>Disconnect to return to your local projects.</p>}
      </section>
      {offer && <Dialog.Root open onOpenChange={open => { if (!open) offer.answer(false) }}>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector action-dialog">
            <Dialog.Title>Copy local work to this wallet?</Dialog.Title>
            <Dialog.Description>This browser has {offer.summary}. Only copy work you have permission to upload.
              The originals will stay on this device.</Dialog.Description>
            <p>{wallet?.account.slice(0, 8)}…{wallet?.account.slice(-6)}</p>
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
