import { useEffect, useState } from 'react'
import { IconKey } from '@stemproof/ui'
import { LinkRow } from './Room'
export function Settings() {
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
      <h2>Studio settings</h2>
      <LinkRow
        href="#workspace"
        title="Workspace"
        detail="Manage the reviewed contributor list, payment orders and recovery."
        icon={<IconKey />}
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
        icon={<IconKey />}
      />
      <h2>On this device</h2>
      <p className="room-note">
        {usage && usage + '. '}Clearing site data deletes your drafts and order history. Save recovery files
        first. Keep your key and its passphrase separately.
      </p>
      <div className="room-list">
        <div>
          Appearance
          <p className="sp-field-hint">Use the theme button at the top to switch between light and dark.</p>
        </div>
      </div>
      <div className="room-list">
        <div>
          Keep project storage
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
      <div className="room-list">
        Task guide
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
      <div className="room-list">
        Reduce motion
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
      </div>
      <p role="status">{message}</p>
      <h2>Sharing and account</h2>
      <LinkRow
        href="#team"
        title="Team settings"
        detail="Manage membership, notifications and encrypted file access."
        icon={<IconKey />}
      />
    </section>
  )
}
