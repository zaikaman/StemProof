import { useState } from 'react'
import { useWallet } from './wallet/WalletContext'
import { joinHash } from './webOrigin'

async function post(path: string, body: Record<string,string>) {
  const response = await fetch('/api/v1/login' + path, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error('Sign-in failed')
  return response.json()
}

export function WalletSignIn() {
  const { wallet, openModal } = useWallet()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function login() {
    if (!wallet) return openModal({ autoClose: true })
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
      setError('Sign-in failed. Use a wallet that supports message signing on Stellar Testnet and try again.')
    }
  }
  return <div>
    <p className="sp-field-hint">Your wallet is your account. If you lose access to it, StemProof cannot recover your account.</p>
    <button type="button" className="fc-btn fc-btn-primary fc-btn-sm" disabled={busy} onClick={login}>
      {busy ? 'Approve in your wallet…' : wallet ? 'Sign in with ' + wallet.account.slice(0,6) + '…' + wallet.account.slice(-5) : 'Connect wallet to sign in'}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>
}
