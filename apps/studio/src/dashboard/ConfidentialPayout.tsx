import { reviewConfidential } from '../../../../packages/privateReview.ts'
import { useState } from 'react'
import type { PayoutWallet } from '@stemproof/stellar'
import { Fingerprint } from '@stemproof/ui'
import { limits } from '../../../../packages/protocolLimits'
import { CATALOG, confidentialProfile } from '../../../../packages/stellar/src/deployment'
import { authorize, download, enc, hex, request } from '../catalog/api'
import { rememberOrderRefs } from '../catalog/mixRecovery'
import { formatXlm } from '../orders/money'

const api = '/api/v4/'
const scope = { api, deployment: CATALOG } as const
type Receipt = {
  proofSystem: string
  bytes: Uint8Array
  orderId: string
  payer: string
  payee: string
  tx: string
}

function base64(data: Uint8Array) {
  let binary = ''
  for (let i = 0; i < data.length; i += 32768) binary += String.fromCharCode(...data.subarray(i, i + 32768))
  return btoa(binary)
}

async function wrappingKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export function ConfidentialPayout({ wallet }: { wallet: PayoutWallet }) {
  const [receipt, setReceipt] = useState<Receipt>()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const buyer = wallet.account === receipt?.payer

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    setAmount('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to check this payment.')
    } finally {
      setBusy(false)
    }
  }

  async function load(file?: File) {
    setReceipt(undefined)
    if (!file) return
    if (file.size > limits.conf + limits.proof) throw Error('Receipt exceeds the verification limit.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const result = JSON.parse(reviewConfidential(bytes))
    if (result.reason !== 'VIEW_KEY_MISSING') throw Error('Choose a verified Testnet settlement receipt.')
    setReceipt({ bytes, ...result })
  }

  async function deliver(form: HTMLFormElement) {
    if (!receipt) return
    const { orderId, bytes } = receipt
    const path = 'deliveries/' + orderId + '/view-key'
    const fields = new FormData(form)
    const password = String(fields.get('password'))
    const recipient = buyer ? String(fields.get('recipient')).trim() : wallet.account
    const additionalData = enc([confidentialProfile.epoch, orderId, recipient])
    const file = fields.get('opening')
    form.reset()
    let opening: Uint8Array<ArrayBuffer> | undefined
    try {
      if (buyer) {
        if (!(file instanceof File) || file.size !== 76)
          throw Error('Choose the 76-byte view key for this receipt.')
        opening = new Uint8Array(await file.arrayBuffer())
      } else {
        const proof = await authorize(wallet, 'view_key', orderId, scope)
        const response = await request<{ orderId?: string; recipient?: string; ciphertext?: string }>(
          path,
          enc({ wallet: wallet.account, ...proof }),
          'POST',
          api,
        )
        if (
          response.orderId !== orderId ||
          response.recipient !== recipient ||
          response.ciphertext?.length !== 160
        )
          throw Error('The delivery does not match this wallet and receipt.')
        const data = Uint8Array.from(atob(response.ciphertext), (c) => c.charCodeAt(0))
        const key = await wrappingKey(password, data.slice(0, 16))
        try {
          opening = new Uint8Array(
            await crypto.subtle.decrypt(
              { name: 'AES-GCM', iv: data.slice(16, 28), additionalData },
              key,
              data.slice(28),
            ),
          )
        } catch {
          throw Error('Check the passphrase or request a new delivery.')
        }
      }
      const report = JSON.parse(reviewConfidential(bytes, opening))
      if (report.reason !== 'CONFIDENTIAL_MATCH') throw Error('This key does not match the settlement.')
      if (buyer) {
        const salt = crypto.getRandomValues(new Uint8Array(16))
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const key = await wrappingKey(password, salt)
        const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, opening)
        const ciphertext = base64(new Uint8Array([...salt, ...iv, ...new Uint8Array(sealed)]))
        const receiptData = base64(bytes)
        const payloadDigest = hex(
          new Uint8Array(await crypto.subtle.digest('SHA-256', enc([recipient, ciphertext, receiptData]))),
        )
        const proof = await authorize(wallet, 'share_view_key', orderId, { ...scope, payloadDigest })
        await request(
          path,
          enc({ wallet: wallet.account, ...proof, recipient, receipt: receiptData, ciphertext }),
          'PUT',
          api,
        )
        rememberOrderRefs({
          orderId,
          txHash: receipt.tx,
          account: wallet.account,
          settlementMode: 'confidential',
          viewKeyRef: '/api/v4/' + path,
        })
        setStatus('Encrypted key saved for this recipient. Send the passphrase separately.')
      } else {
        const name = orderId + '.spview'
        download(name, opening)
        rememberOrderRefs({
          orderId,
          txHash: receipt.tx,
          account: wallet.account,
          settlementMode: 'confidential',
          viewKeyRef: name,
        })
        setStatus('View key verified and downloaded.')
      }
      setAmount(formatXlm(report.amount))
    } finally {
      opening?.fill(0)
    }
  }

  return (
    <details
      className="md-section conf-payout"
      onToggle={(event) => {
        if (!event.currentTarget.open) setAmount('')
      }}
    >
      <summary>Confidential payments</summary>
      <div className="conf-files">
        <p>
          Check one encrypted payment here. These receipts stay separate from public totals and CSV exports.
        </p>
        <label className="perm-field">
          Settlement receipt (.conf)
          <input
            type="file"
            accept=".conf"
            disabled={busy}
            onChange={(e) => void run(() => load(e.target.files?.[0]))}
          />
        </label>
        {receipt && (
          <>
            <Fingerprint label="Transaction" value={receipt.tx} />
            <span>
              {receipt.proofSystem === 'UltraHonk-ZK' ? 'UltraHonk-ZK' : 'Historical / UltraHonk (non-ZK)'}
            </span>
            <strong>
              {receipt.payee === wallet.account ? 'Payout' : 'Payment'} ·{' '}
              {amount ? amount + ' XLM' : 'Amount redacted'}
            </strong>
            {amount && (
              <button className="fc-btn" onClick={() => setAmount('')}>
                Hide amount
              </button>
            )}
            {receipt.proofSystem !== 'UltraHonk-ZK' ? (
              <p>Use the offline verifier and original view key to review this historical payment.</p>
            ) : (
              <form
                key={receipt.orderId}
                className="conf-files"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(() => deliver(e.currentTarget))
                }}
              >
                {buyer && (
                  <>
                    <label className="perm-field">
                      Auditor view key (.spview)
                      <input type="file" required name="opening" accept=".spview" />
                    </label>
                    <label className="perm-field">
                      Recipient wallet
                      <input name="recipient" required pattern="G[A-Z2-7]{55}" defaultValue={receipt.payee} />
                    </label>
                    <p>
                      Use a unique passphrase. Sharing replaces this recipient’s encrypted copy. Send the
                      receipt and passphrase separately.
                    </p>
                  </>
                )}
                <label className="perm-field">
                  Delivery passphrase (12 or more characters)
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={12}
                    autoComplete={buyer ? 'new-password' : 'off'}
                  />
                </label>
                <button disabled={busy} className="fc-btn fc-btn-primary">
                  {buyer ? 'Encrypt and share view key' : 'Unlock and download view key'}
                </button>
              </form>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </div>
    </details>
  )
}
