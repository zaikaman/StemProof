import { useEffect, useState } from 'react'
import { IconKey, IconLayers, IconShieldCheck, SymbolIcon } from '@stemproof/ui'
import { useWallet } from './wallet/WalletContext'
import { isLiveSite } from './webOrigin'
import { LinkRow } from './Room'
export function Settings() {
  const wallet=useWallet()
  const [usage, set] = useState('')
  const [message, tell] = useState('')
  useEffect(() => {
    void navigator.storage
      ?.estimate()
      .then((s) => set(Math.ceil((s.usage ?? 0) / 1048576) + ' MiB used by this site'))
      .catch(() => set('Storage estimate unavailable'))
  }, [])
  return (
    <section className="room">
      <h1 className="fc-page-title">Studio settings</h1>
      <LinkRow
        href="#workspace"
        title="Workspace"
        detail="Manage the reviewed contributor list, payment orders and recovery."
        icon={<IconLayers />}
      />
      <LinkRow
        href="#contributor"
        title="Signing keys"
        detail="Set up or unlock your personal musician or editor key."
        icon={<IconKey />}
      />
      <LinkRow
        href="#reviewer"
        title="Independent reviewer"
        detail="Confirm the roster and prepare a team file for the producer and client."
        icon={<IconShieldCheck />}
      />
      <h2>On this device</h2>
      <p className="room-note">
        {usage && usage + '. '}Clearing site data deletes your drafts and order history. Save recovery files
        first. Keep your key and its passphrase separately.
      </p>
      <div className="sp-card p-0 overflow-hidden divide-y divide-[var(--border-faint)]">
        <div className="room-list border-t-0 px-4">
          <div>
            <strong>Appearance</strong>
            <p className="sp-field-hint">Use the theme button at the top to switch between light and dark.</p>
          </div>
        </div>
        <div className="room-list border-t-0 px-4">
          <div>
            <strong>Keep project storage</strong>
            <p className="sp-field-hint">Request protection from automatic browser cleanup.</p>
          </div>
          <button
            className="fc-btn fc-btn-secondary"
            onClick={async () => {
              try {
                tell(
                  (await navigator.storage.persist())
                    ? 'Persistent storage enabled.'
                    : 'Your browser declined persistent storage. Keep external backups.',
                )
              } catch {
                tell('Storage controls unavailable in this browser.')
              }
            }}
          >
            Request persistence
          </button>
        </div>
        <div className="room-list border-t-0 px-4">
          <strong>Task guide</strong>
          <button
            className="fc-btn fc-btn-secondary"
            onClick={() => {
              try {
                localStorage.removeItem('sp-hide-guide')
                tell('The tour will start on your next visit to Home.')
              } catch {
                tell('Browser preferences unavailable.')
              }
            }}
          >
            Restart on Home
          </button>
        </div>
        <div className="room-list border-t-0 px-4">
          <div>
            <strong>Reduce motion</strong>
            <p className="sp-field-hint">Disable decorative animations across studio tools.</p>
          </div>
          <label className="fc-switch">
            <input
              type="checkbox"
              aria-label="Reduce motion"
              defaultChecked={document.documentElement.classList.contains('still')}
              onChange={(e) => {
                document.documentElement.classList.toggle('still', e.target.checked)
                try {
                  localStorage.setItem('sp-still', String(e.target.checked))
                } catch {
                  tell('Applied to this session only.')
                }
              }}
            />
            <span className="fc-switch-track" aria-hidden="true" />
          </label>
        </div>
      </div>
      {message && (
        <p role="status" className="sp-field-hint mt-3">
          {message}
        </p>
      )}
      <h2>Sharing and account</h2>
      {isLiveSite() && (
        <div className="sp-card p-0 overflow-hidden mb-3">
          <div className="room-list border-t-0 px-4">
            <div>
              <strong>Stellar testnet wallet</strong>
              <p className="sp-field-hint break-all">
                {wallet.wallet?.account || 'Only needed to receive a payout or pay for a license.'}
              </p>
            </div>
            <button type="button" className="fc-btn fc-btn-secondary" onClick={() => wallet.openModal()}>
              {wallet.wallet ? 'Manage wallet' : 'Connect wallet'}
            </button>
          </div>
        </div>
      )}
      <LinkRow
        href="#team"
        title="Team settings"
        detail="Manage membership, notifications and encrypted file access."
        icon={<SymbolIcon name="team" />}
      />
    </section>
  )
}
