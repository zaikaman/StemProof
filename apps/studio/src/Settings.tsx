import { useContext, useEffect, useState } from 'react'
import {
  IconArrowRight,
  IconKey,
  IconLayers,
  IconShieldCheck,
  IconSun,
  IconMoon,
  Spinner,
  StudioHeading,
  StudioTheme,
  teamLinks,
  SymbolIcon,
} from '@stemproof/ui'
import { KeyManager } from './keys/KeyManager'
import { useWallet } from './wallet/WalletContext'
import { isLiveSite } from './webOrigin'

export function Settings({ keysOpen, connected }: { keysOpen: boolean; connected: boolean }) {
  const wallet = useWallet()
  const appearance = useContext(StudioTheme)
  const [usage, setUsage] = useState('')
  const [persistent, setPersistent] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [storageMessage, setStorageMessage] = useState('')
  const [message, tell] = useState('')
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then((s) => setUsage(Math.ceil((s.usage ?? 0) / 1048576) + ' MiB used by this site.'))
      .catch(() => setUsage('Storage estimate unavailable.'))
    void navigator.storage
      ?.persisted?.()
      .then((enabled) => {
        if (enabled) setPersistent(true)
      })
      .catch(() => {})
  }, [])

  async function requestPersistence() {
    setRequesting(true)
    try {
      if (await navigator.storage.persist()) {
        setPersistent(true)
        setStorageMessage('Persistent storage enabled.')
      } else {
        setStorageMessage('Your browser declined persistent storage. Keep external backups.')
      }
    } catch {
      setStorageMessage('Storage controls unavailable in this browser.')
    } finally {
      setRequesting(false)
    }
  }

  return (
    <>
      <StudioHeading title="Studio settings">
        <p>Control how Studio works on this device and manage your Stellar wallet.</p>
      </StudioHeading>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Studio settings">
          <div className="settings-sections">
            <a href="#settings" aria-current={!keysOpen ? 'page' : undefined}>
              <IconLayers /> On this device
            </a>
            {!isLiveSite() && <a href="#settings/keys" aria-current={keysOpen ? 'page' : undefined}>
              <IconKey /> Signing keys
            </a>}
          </div>
          <div className="settings-links">
            <a href="#payments">
              <SymbolIcon name="home" /> Payment history <IconArrowRight />
            </a>
            {!isLiveSite() && <a href="#reviewer">
              <IconShieldCheck /> Independent reviewer <IconArrowRight />
            </a>}
            <a href={connected ? teamLinks.account : teamLinks.inbox}>
              <SymbolIcon name="team" /> {connected ? 'Team account' : 'Local collaboration'}{' '}
              <IconArrowRight />
            </a>
          </div>
        </nav>
        {keysOpen && !isLiveSite() ? (
          <div className="settings-keys">
            <KeyManager />
          </div>
        ) : (
          <section className="room preferences">
            <h2>On this device</h2>
            {appearance && (
              <div className="preference">
                <div>
                  <strong>Appearance</strong>
                  <p>Choose a theme for Studio and Verify.</p>
                </div>
                <div className="fc-segmented" role="group" aria-label="Appearance">
                  {(['light', 'dark'] as const).map((theme) => (
                    <button
                      key={theme}
                      aria-pressed={appearance.theme === theme}
                      onClick={() => appearance.theme !== theme && appearance.toggle()}
                    >
                      {theme === 'light' ? (
                        <>
                          <IconSun size={15} /> Light
                        </>
                      ) : (
                        <>
                          <IconMoon size={15} /> Dark
                        </>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="preference">
              <div>
                <strong>Reduce motion</strong>
                <p>Turn off decorative animations across Studio.</p>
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
            <div className="preference">
              <div>
                <strong>Task guide</strong>
                <p>See how to start a project, sign a part or review a mix.</p>
              </div>
              <button
                className="fc-btn fc-btn-secondary"
                onClick={() => {
                  try {
                    localStorage.setItem('sp-hide-guide', 'restart')
                    tell('The tour will start on your next visit to Home.')
                  } catch {
                    tell('Browser preferences unavailable.')
                  }
                }}
              >
                Restart on Home
              </button>
            </div>
            {message && (
              <p role="status" className="sp-field-hint mb-3">
                {message}
              </p>
            )}
            <div className="preference">
              <div>
                <strong>Keep project storage</strong>
                <p>
                  {usage}{' '}
                  {persistent
                    ? 'Protected from automatic cleanup.'
                    : 'Ask the browser to keep drafts and orders during automatic cleanup.'}
                </p>
                {storageMessage && <p role="status">{storageMessage}</p>}
              </div>
              {!persistent && (
                <button
                  className="fc-btn fc-btn-secondary"
                  disabled={requesting}
                  onClick={requestPersistence}
                >
                  {requesting && <Spinner size={13} />}
                  {requesting ? 'Requesting…' : 'Request persistence'}
                </button>
              )}
            </div>
            <p className="room-note">
              Clearing site data deletes drafts and order history. Save recovery files first.
            </p>
            {isLiveSite() && (
              <div className="preference">
                <div>
                  <strong>Stellar testnet wallet</strong>
                  <p className="break-all">
                    {wallet.wallet?.account || 'Connect to receive a payout or pay for a license.'}
                  </p>
                </div>
                <button className="fc-btn fc-btn-secondary" onClick={() => wallet.openModal()}>
                  {wallet.wallet ? 'Manage wallet' : 'Connect wallet'}
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  )
}
