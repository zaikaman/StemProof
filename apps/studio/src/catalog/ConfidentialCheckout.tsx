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
import { proofInput } from '../../../../packages/stellar/src/compliance'
import { commitments } from '../../../../circuits/private-terms/terms'
import { complianceProfile } from '../../../../packages/stellar/src/deployment'
import { authorize, hex } from './api'
import { ComplianceExport, ViewKeyExport } from './Delivery'
import { download, issue } from './api'
import { rememberOrderRefs } from './mixRecovery'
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
  const [proof, setProof] = useState<Uint8Array>()
  const license =
    offer.floor && row.signature
      ? privateLicense(stem.grant, row, wallet.account, offer, row.signature)
      : undefined
  const deal = license?.deal
  const brief = deal && commitments(deal).brief
  const makeInput =
    license && deal && prepared
      ? () => proofInput(license.purchase, deal, prepared.transfer, prepared.key)
      : undefined
  async function saveProof(data: Uint8Array) {
    const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data))))
    const auth = await authorize(wallet, 'zk_proof', id, {
      api: '/api/v4/compliance/',
      deployment: complianceProfile,
      payloadDigest: digest,
    })
    const result = await fetch('/api/v4/orders/' + id + '/zk-proof', {
      method: 'POST',
      redirect: 'error',
      body: new Uint8Array(data),
      headers: {
        'x-stemproof-brief': brief!,
        'x-stemproof-wallet': wallet.account,
        'x-stemproof-nonce': auth.nonceId,
        'x-stemproof-signature': auth.signature,
      },
    })
    if (!result.ok) {
      const contentType = (result.headers.get('content-type') ?? '').toLowerCase()
      let detail = ''
      if (contentType.includes('application/json') || contentType.includes('text/plain')) {
        const raw = (await result.text().catch(() => '')).trim()
        if (contentType.includes('application/json')) {
          try {
            const payload = JSON.parse(raw) as { error?: unknown; message?: unknown } | null
            const value =
              typeof payload?.error === 'string'
                ? payload.error
                : typeof payload?.message === 'string'
                  ? payload.message
                  : ''
            detail = value.replace(/\s+/g, ' ').trim().slice(0, 200)
          } catch {
            detail = ''
          }
        } else if (raw) {
          detail = raw.replace(/\s+/g, ' ').slice(0, 200)
        }
      }
      const statusText = result.statusText ? ` ${result.statusText}` : ''
      throw new Error(
        detail
          ? `Proof upload failed (HTTP ${result.status}): ${detail.replace(/[.!?]+$/, '')}.`
          : `Proof upload failed (HTTP ${result.status}${statusText}).`,
      )
    }
    const txHash = tx ?? saved()
    rememberOrderRefs({
      orderId: id,
      account: wallet.account,
      settlementMode: 'confidential',
      zkProofRef: '/api/v4/orders/' + id + '/zk-proof',
      ...(txHash ? { txHash } : {}),
    })
  }
  const saved = () => {
    try {
      const hash = JSON.parse(
        localStorage.getItem(receiptSlot(id, deal ? complianceProfile : undefined)) ?? 'null',
      )?.hash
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
          proof,
        )
        setTx(hash)
      }
      setStatus('Checking the ledger certificate…')
      const data = await collectConfidential(purchase, brief)
      setReceipt(data)
      if (data) {
        const txHash = tx ?? saved()
        rememberOrderRefs({
          orderId: id,
          account: wallet.account,
          settlementMode: 'confidential',
          ...(txHash ? { txHash } : {}),
        })
      }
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
      {!tx && (
        <TransferFiles
          onChange={(next) => {
            setPrepared(next)
            setProof(undefined)
          }}
        />
      )}
      {!tx && prepared && !matches && <p role="alert">The transfer does not match this counteroffer.</p>}
      {tx && (
        <a href={testnetTxUrl(tx)} target="_blank" rel="noreferrer">
          Inspect transaction on Testnet
        </a>
      )}
      {matches && prepared && (
        <ViewKeyExport
          orderId={id}
          opening={prepared.key}
          onExported={(ref) => {
            const txHash = tx ?? saved()
            rememberOrderRefs({
              orderId: id,
              account: wallet.account,
              settlementMode: 'confidential',
              viewKeyRef: ref,
              ...(txHash ? { txHash } : {}),
            })
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {proof && !tx && <p role="status">Campaign proof prepared. Review the payment before signing.</p>}
      {brief && (receipt || (matches && !tx)) && (
        <ComplianceExport
          key={id}
          order={id}
          brief={brief}
          input={makeInput}
          receipt={receipt}
          onPrepared={setProof}
          save={saveProof}
          onDownloaded={(ref) => {
            const txHash = tx ?? saved()
            rememberOrderRefs({
              orderId: id,
              account: wallet.account,
              settlementMode: 'confidential',
              zkProofRef: ref,
              ...(txHash ? { txHash } : {}),
            })
          }}
        />
      )}
      {receipt && brief ? null : receipt ? (
        <button
          type="button"
          className="fc-btn fc-btn-primary"
          onClick={() => download(id + '.conf', receipt)}
        >
          Download settlement receipt
        </button>
      ) : (
        <button
          className="fc-btn fc-btn-primary"
          disabled={busy || (!tx && (!matches || (!!deal && !proof)))}
        >
          {tx ? 'Check settlement' : 'Accept and pay ' + formatXlm(offer.price) + ' encrypted XLM'}
        </button>
      )}
    </form>
  )
}
