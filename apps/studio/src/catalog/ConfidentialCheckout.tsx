import { useState } from 'react'
import { Fingerprint, testnetTxUrl } from '@stemproof/ui'
import type { PayoutWallet } from '@stemproof/stellar'
import {
  collectConfidential,
  payConfidential,
  receiptSlot,
} from '../../../../packages/stellar/src/confidential'
import { privateLicense, type Permission } from '../../../../packages/stellar/src/permission'
import { TransferFiles, type Prepared } from './LicenseScreen'
import { ViewKeyExport } from './Delivery'
import { download, issue } from './api'
import type { Listing } from './arrangement'
import { formatXlm } from '../orders/money'

export function ConfidentialCheckout({
  row,
  wallet,
  stem,
  validateScope,
}: {
  row: Permission
  wallet: PayoutWallet
  stem: Listing
  validateScope: ((row: Permission) => void) | undefined
}) {
  const [prepared, setPrepared] = useState<Prepared>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<Uint8Array>()
  const offer = row.response!
  const id = offer.transferId!
  const saved = () => {
    try {
      const hash = JSON.parse(localStorage.getItem(receiptSlot(id)) ?? 'null')?.hash
      return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) ? hash : undefined
    } catch {
      return undefined
    }
  }
  const [tx, setTx] = useState(saved)
  const matches = prepared?.id === id && prepared.price === offer.price
  async function submit() {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      if (!row.signature || !validateScope) throw Error('Missing signed terms.')
      validateScope(row)
      const { purchase } = privateLicense(stem.grant, row, wallet.account, offer, row.signature)
      if (!tx) {
        if (!prepared || !matches) throw Error('Select the transfer and opening for this counteroffer.')
        if (+offer.validUntil <= Date.now() / 1000 + 180) throw Error('Request more time before signing.')
        const hash = await payConfidential(
          purchase,
          prepared.transfer,
          prepared.key,
          offer.price,
          wallet,
          setStatus,
        )
        setTx(hash)
      }
      setStatus('Checking the ledger certificate…')
      const data = await collectConfidential(purchase)
      setReceipt(data)
      setStatus(
        data
          ? 'Payment verified. Download the receipt for offline review.'
          : 'Waiting for Stellar confirmation and the next archive checkpoint. Check again in a few minutes.',
      )
    } catch (e) {
      setTx(saved())
      setError(issue(e))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="conf-checkout"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <strong>Encrypted Testnet checkout · UltraHonk ZK</strong>
      <p>
        This settles one recording. It does not export a licensed mix. Both wallet addresses remain public.
      </p>
      <Fingerprint label="Transfer" value={id} />
      {!tx && <TransferFiles onChange={setPrepared} />}
      {!tx && prepared && !matches && <p role="alert">The transfer does not match this counteroffer.</p>}
      {tx && (
        <a href={testnetTxUrl(tx)} target="_blank" rel="noreferrer">
          Inspect transaction on Testnet
        </a>
      )}
      {matches && prepared && <ViewKeyExport orderId={id} opening={prepared.key} />}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {receipt ? (
        <button
          type="button"
          className="fc-btn fc-btn-primary"
          onClick={() => download(id + '.conf', receipt)}
        >
          Download settlement receipt
        </button>
      ) : (
        <button className="fc-btn fc-btn-primary" disabled={busy || (!tx && !matches)}>
          {tx ? 'Check settlement' : 'Accept and pay ' + formatXlm(offer.price) + ' encrypted XLM'}
        </button>
      )}
    </form>
  )
}
