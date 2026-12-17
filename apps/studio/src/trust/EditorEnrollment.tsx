import { useEffect, useState } from 'react'
import {
  canonical,
  IconKey,
  IconWallet,
  proofBytes,
  provisionedRoots,
  Spinner,
  type Scope,
  type TrustSnapshot,
} from '@stemproof/ui'
import { StrKey } from '@stemproof/stellar'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import { principal } from '../orders/db'
import { useWallet } from '../wallet/WalletContext'
import { hex } from '../keys/keyfile'

export const CHALLENGE_TTL_MS = 300_000
export const CLOCK_SKEW_MS = 60_000

export function validateChallengeWindow(expires: string, now = Date.now()): boolean {
  const end = Date.parse(expires)
  return (
    Number.isFinite(end) &&
    end > now - CLOCK_SKEW_MS &&
    end <= now + CHALLENGE_TTL_MS + CLOCK_SKEW_MS
  )
}

function shortAddress(address: string): string {
  return address.slice(0, 4) + '...' + address.slice(-4)
}

function needsEditorEnrollment(info: TrustSnapshot | null | undefined): boolean {
  return Boolean(
    info &&
      info.automatic &&
      info.available &&
      info.producer &&
      !info.bindings.length &&
      !info.history.length,
  )
}

export function EditorEnrollment({
  scope,
  trustInfo,
  refresh,
}: {
  scope: Scope
  trustInfo?: TrustSnapshot | null | undefined
  refresh: () => void
}) {
  const { wallet, openModal } = useWallet()
  const [fetched, setFetched] = useState<TrustSnapshot | null>(null)
  const [busy, wait] = useState(false)
  const [status, setStatus] = useState('')
  const [error, fail] = useState('')
  const base = '/api/v2/spaces/' + scope.space + '/projects/' + scope.project + '/'
  const managed = trustInfo !== undefined

  async function request(action: string, body?: object) {
    const r = await fetch(base + action, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, operationId: crypto.randomUUID() }),
      }),
    })
    const data = await r.json().catch(() => null)
    if (!r.ok) {
      throw Error(
        typeof data?.error === 'string' && data.error
          ? data.error
          : 'Could not reach the project trust service. Check your sign-in and try again.',
      )
    }
    return data
  }

  useEffect(() => {
    if (managed) return
    let active = true
    void request('trust')
      .then((info) => {
        if (active) setFetched(info)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [base, managed])

  const activeInfo = managed ? trustInfo : fetched
  if (!needsEditorEnrollment(activeInfo)) return null

  async function register() {
    if (!wallet) return openModal({ autoClose: true })
    if (wallet.walletId === 'albedo') {
      fail('Albedo supports checkout only. Switch to Freighter, xBull, LOBSTR, or Hana to register as editor.')
      return
    }
    if (!principal) {
      fail('Sign in to your workspace account before verifying the editor wallet.')
      return
    }
    wait(true)
    fail('')
    setStatus('Checking private transfer setup…')
    try {
      const { prepareTransfers } = await import('../Team')
      await prepareTransfers(wallet)
      setStatus('Requesting editor verification challenge…')
      const { revision } = await request('trust')
      const fields = {
        expectedRevision: revision,
        network: 'testnet',
        purpose: 'enroll',
        role: 'editor',
        part: 'Editor',
        payout: null,
        publicKey: hex(StrKey.decodeEd25519PublicKey(wallet.account)),
      }
      const { statement, id, expires, nonce, subjectProof } = await request('challenges', fields)
      if (
        !Number.isSafeInteger(revision) ||
        !validateChallengeWindow(expires) ||
        !/^[a-f0-9]{64}$/.test(nonce) ||
        !/^[a-f0-9-]{36}$/.test(id) ||
        !provisionedRoots().some((root) => root.issuer === statement.issuer) ||
        canonical(statement) !==
          canonical({
            ...fields,
            ...scope,
            id,
            subject: principal,
            nonce,
            expires,
            issuer: statement.issuer,
            epoch: TESTNET_IDENTITY.epoch,
          })
      ) {
        throw Error('Enrollment challenge did not match this project or device clock. Check your system time and try again.')
      }
      setStatus('Approve the signing request in ' + wallet.walletName + '…')
      const keyProof = await wallet.proveEditor(new TextDecoder().decode(proofBytes('key', statement)))
      setStatus('Saving editor verification…')
      await request('bindings', {
        expectedRevision: revision,
        challengeId: id,
        subjectProof,
        keyProof,
        payoutFormat: 'sep53',
        payoutProof: null,
      })
      setStatus('')
      setFetched(null)
      refresh()
    } catch (err) {
      setStatus('')
      if (err instanceof Error && err.message.includes('WalletRefused')) {
        fail('Wallet signature was cancelled. Approve the signing prompt in your wallet to continue.')
      } else if (err instanceof Error && err.message.includes('WalletChanged')) {
        fail('Wallet disconnected or switched off Stellar Testnet. Reconnect on Testnet and try again.')
      } else if (err instanceof Error && err.message) {
        fail(err.message)
      } else {
        fail('Could not verify the editor wallet. Check your project and account, then try again.')
      }
    } finally {
      wait(false)
    }
  }

  return (
    <section className="trust-editor-panel" aria-labelledby="editor-enroll-heading">
      <div className="trust-editor-head">
        <span className="trust-editor-icon" aria-hidden="true">
          <IconKey size={18} />
        </span>
        <div className="trust-editor-copy">
          <h3 id="editor-enroll-heading">Who signs the final mix?</h3>
          <p className="room-note m-0">
            Use the same Stellar wallet to register and sign the finished WAV. First setup asks for two matching signatures to protect private files, then one signature to register.
          </p>
        </div>
      </div>

      <div className="trust-editor-actions">
        <div className="trust-editor-wallet">
          <IconWallet size={14} />
          {wallet ? (
            <>
              <span className="sp-mono">{shortAddress(wallet.account)}</span>
              <span className="sp-field-hint">{wallet.walletName}</span>
              <button
                type="button"
                className="fc-btn fc-btn-ghost fc-btn-sm"
                disabled={busy}
                onClick={() => openModal()}
              >
                Switch wallet
              </button>
            </>
          ) : (
            <span className="sp-field-hint">No wallet connected</span>
          )}
        </div>

        <button
          type="button"
          className="fc-btn fc-btn-primary"
          disabled={busy}
          onClick={() => void register()}
        >
          {busy && <Spinner size={14} />}
          {busy ? 'Verifying wallet…' : wallet ? 'Sign as editor' : 'Connect wallet'}
        </button>
      </div>

      {busy && status && (
        <p role="status" className="sp-alert sp-alert-info m-0">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="sp-alert sp-alert-fail m-0">
          {error}
        </p>
      )}
    </section>
  )
}
