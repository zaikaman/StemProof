import { useState } from 'react'
import type { PayoutWallet } from '@stemproof/stellar'
import { joinHash } from './webOrigin'

async function post(path: string, body: Record<string,string>) {
  const response = await fetch('/api/v1/login' + path, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error('Sign-in failed')
  return response.json()
}

export function WalletSignIn({ wallet, switchWallet }: {
  wallet: PayoutWallet
  switchWallet: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function login() {
    setBusy(true)
    setError('')
    try {
      const { nonce } = await post('/challenge', { wallet: wallet.account })
      const signature = await wallet.signLogin(nonce)
      await post('', { signature })
      if (!joinHash.test(location.hash)) history.replaceState(null, '', location.pathname + location.search + '#team')
      location.reload()
    } catch {
      setBusy(false)
      setError('Sign-in failed. Check your wallet and try again.')
    }
  }
  return (
    <div className="sp-login-confirm">
      <code className="break-all">{wallet.account}</code>
      <p className="sp-field-hint">If you lose this wallet, we can’t recover your account.</p>
      {error && <p role="alert">{error}</p>}
      <div className="sp-modal-footer">
        <button type="button" className="fc-btn fc-btn-ghost fc-btn-sm" disabled={busy} onClick={switchWallet}>
          Switch wallet
        </button>
        <button type="button" className="fc-btn fc-btn-primary fc-btn-sm" disabled={busy} onClick={login}>
          {busy ? 'Approve in your wallet…' : 'Sign in'}
        </button>
      </div>
    </div>
  )
}
