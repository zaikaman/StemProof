import { useState } from 'react'
import { Dialog, IconUser, IconWallet, IconX } from '@stemproof/ui'
import { useAccount } from './AccountBoundary'
import { useWallet, WalletTopbarButton } from './wallet/WalletContext'
import { isLiveSite } from './webOrigin'

export function AccountMenu({ available }: { available: boolean }) {
  const account = useAccount()
  const { wallet, openModal } = useWallet()
  const [open, setOpen] = useState(false)
  const [problem, report] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  if (!isLiveSite()) return null
  if (!account.id) {
    if (!available) return <WalletTopbarButton />
    return (
      <button type="button" className="fc-btn fc-btn-primary sp-topbar-pill"
        aria-label="Sign in to Team" onClick={() => openModal({ signIn: true })}>
        <IconWallet size={15} />
        <span className="sp-topbar-label">Sign in</span>
      </button>
    )
  }

  async function logout() {
    report('')
    setSigningOut(true)
    try {
      await account.logout()
    } catch (error) {
      setSigningOut(false)
      report(error instanceof Error ? error.message : 'Sign-out failed. Try again.')
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="fc-btn fc-btn-secondary sp-topbar-pill"
          aria-label={'Workspace account ' + account.wallet}>
          <IconUser size={15} />
          <span className="sp-topbar-label">{account.wallet.slice(0, 5)}…{account.wallet.slice(-4)}</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector sp-account-dialog">
          <div className="sp-modal-head">
            <div>
              <Dialog.Title>Account</Dialog.Title>
              <Dialog.Description className="sp-mono break-all">{account.wallet}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                <IconX size={15} />
              </button>
            </Dialog.Close>
          </div>
          {wallet && wallet.account !== account.wallet && (
            <p className="sp-field-hint">Connected wallet differs from your sign-in address.</p>
          )}
          <div className="sp-modal-list">
            <a className="sp-account-action" href="#team" onClick={() => setOpen(false)}>Team inbox</a>
            <button type="button" className="sp-account-action" onClick={() => {
              setOpen(false)
              openModal()
            }}>{wallet ? 'Manage wallet' : 'Connect wallet'}</button>
            <a className="sp-account-action" href="#settings" onClick={() => setOpen(false)}>Studio settings</a>
            <button type="button" className="sp-account-action" disabled={signingOut} onClick={logout}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
          {problem && <p role="alert">{problem}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
