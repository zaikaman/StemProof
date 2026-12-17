import { WalletSignIn } from './WalletSignIn'
import { useState } from 'react'
import { Dialog, IconUser, IconX, Spinner, StatusBadge } from '@stemproof/ui'
import { useAccount } from './AccountBoundary'
import { useWallet } from './wallet/WalletContext'
import { formatXlm } from './orders/money'
import { isLiveSite } from './webOrigin'

export function AccountMenu({ available }: { available: boolean }) {
  const account = useAccount()
  const { wallet, balanceStroops, openModal: openWalletModal } = useWallet()
  const [open, setOpen] = useState(false)
  const [problem, report] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  if (!isLiveSite()) return null

  const signedIn = Boolean(account.id)
  const label = signedIn
    ? account.wallet.slice(0,5) + '…' + account.wallet.slice(-4)
    : available
      ? 'Sign in'
      : 'Account'
  const funded = typeof balanceStroops === 'string' && BigInt(balanceStroops) > 0n

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className={
            available && !signedIn
              ? 'fc-btn fc-btn-primary sp-topbar-pill'
              : 'fc-btn fc-btn-secondary sp-topbar-pill'
          }
          aria-label={signedIn ? 'Workspace account ' + account.wallet : available ? 'Sign in to Team' : 'Account and workspace mode'}
        >
          <IconUser size={15} />
          <span className="sp-topbar-label">{label}</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector" aria-label="Account and identity">
          <div className="sp-modal-head">
            <div>
              <Dialog.Title>Account and identity</Dialog.Title>
              <Dialog.Description>
                Your Stellar wallet identifies your workspace account. Payments and agreements require separate approval.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                <IconX size={15} />
              </button>
            </Dialog.Close>
          </div>

          <div className="sp-modal-list">
            <div className="sp-modal-row">
              <div className="sp-modal-row-main">
                <div className="sp-modal-row-title">
                  <span>Workspace account</span>
                  {signedIn ? (
                    <StatusBadge tone="pass">Signed in</StatusBadge>
                  ) : available ? (
                    <StatusBadge tone="info">Ready</StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">Local mode</StatusBadge>
                  )}
                </div>
                {signedIn ? (
                  <p className="sp-field-hint mt-1">
                    {account.wallet} · {account.spacesCount}{' '}
                    {account.spacesCount === 1 ? 'workspace' : 'workspaces'}
                  </p>
                ) : available ? (
                  <p className="sp-field-hint mt-1">
                    Sign in with your Stellar wallet to join team workspaces, invite musicians, and exchange
                    encrypted files. Signed-out drafts and orders stay separate. Sign out again on this browser to return to them.
                  </p>
                ) : (
                  <p className="sp-field-hint mt-1">
                    Drafts and WAV verification run locally in this browser. Connect{' '}
                    <span className="sp-mono">@stemproof/workspace-service</span> to enable wallet sign-in and
                    encrypted team handoffs.
                  </p>
                )}
              </div>
              <div className="sp-modal-row-actions">
                {signedIn ? (
                  <>
                    <a
                      className="fc-btn fc-btn-secondary fc-btn-sm"
                      href="#team"
                      onClick={() => setOpen(false)}
                    >
                      Team inbox
                    </a>
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm"
                      disabled={signingOut}
                      onClick={() => {
                        report('')
                        setSigningOut(true)
                        void account.logout().catch((error: Error) => {
                          setSigningOut(false)
                          report(error.message)
                        })
                      }}
                    >
                      {signingOut && <Spinner size={13} />}
                      {signingOut ? 'Signing out...' : 'Sign out'}
                    </button>
                    {problem && <p role="alert">{problem}</p>}
                  </>
                ) : available ? (
                  <WalletSignIn />
                ) : (
                  <a
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    href="#team"
                    onClick={() => setOpen(false)}
                  >
                    Team setup
                  </a>
                )}
              </div>
            </div>

            <div className="sp-modal-row">
              <div className="sp-modal-row-main">
                <div className="sp-modal-row-title">
                  <span>Stellar wallet</span>
                  {wallet ? (
                    <StatusBadge tone={funded ? 'pass' : 'warn'}>
                      {funded ? formatXlm(balanceStroops) + ' XLM' : 'Testnet'}
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="neutral">Not connected</StatusBadge>
                  )}
                </div>
                <p className="sp-field-hint mt-1">
                  {wallet
                    ? wallet.walletName + ' · ' + wallet.account.slice(0, 6) + '...' + wallet.account.slice(-6)
                    : 'Connect Freighter / Varial, xBull, LOBSTR, Hana, or Albedo for testnet payments. Signing licenses requires message support.'}
                </p>
              </div>
              <div className="sp-modal-row-actions">
                <button
                  type="button"
                  className="fc-btn fc-btn-secondary fc-btn-sm"
                  onClick={() => {
                    setOpen(false)
                    openWalletModal()
                  }}
                >
                  {wallet ? 'Manage wallet' : 'Connect wallet'}
                </button>
              </div>
            </div>

          </div>

          <div className="sp-modal-footer">
            <a className="fc-btn fc-btn-ghost fc-btn-sm" href="#settings" onClick={() => setOpen(false)}>
              Studio settings
            </a>
            <Dialog.Close asChild>
              <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm">
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
