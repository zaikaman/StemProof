import type { FormEvent } from 'react'
import { Fingerprint, IconShieldCheck, StatusBadge } from '@stemproof/ui'
import type { PasskeyCredentialResult } from '../../../../packages/stellar/src/smartAccountWallet'
import { parseAssetAmount, type AssetSymbol } from '../orders/money'

export function SmartAccountSetup({
  busy,
  hasWallet,
  passkey,
  campaignIdHex,
  assetSymbol,
  assetContract,
  capInput,
  maxOrderInput,
  expiryInput,
  allowedContract,
  contractIdInput,
  onAssetSymbolChange,
  onCapInputChange,
  onMaxOrderInputChange,
  onExpiryInputChange,
  onAllowedContractChange,
  onContractIdInputChange,
  onCreatePasskey,
  onDeployOnChain,
  onEnrollAccount,
}: {
  busy: boolean
  hasWallet: boolean
  passkey: PasskeyCredentialResult | undefined
  campaignIdHex: string
  assetSymbol: AssetSymbol
  assetContract: string
  capInput: string
  maxOrderInput: string
  expiryInput: string
  allowedContract: string
  contractIdInput: string
  onAssetSymbolChange: (symbol: AssetSymbol) => void
  onCapInputChange: (value: string) => void
  onMaxOrderInputChange: (value: string) => void
  onExpiryInputChange: (value: string) => void
  onAllowedContractChange: (value: string) => void
  onContractIdInputChange: (value: string) => void
  onCreatePasskey: () => void
  onDeployOnChain: () => void
  onEnrollAccount: (e: FormEvent) => void
}) {
  const deployCmd = passkey && campaignIdHex
    ? `pwsh -File scripts/deploy-smart-account.ps1 -Origin ${window.location.origin} -RootPasskeyHex ${passkey.rootPubkeyHex} -CredentialIdBase64Url ${passkey.credentialId} -CampaignIdHex ${campaignIdHex} -ExpiresAtUtc ${Math.floor(Date.parse(expiryInput + 'Z') / 1000)} -AssetContractId ${assetContract} -BudgetCapUnits ${(() => { try { return parseAssetAmount(capInput, assetSymbol).toString() } catch { return '0' } })()} -MaxPerOrderUnits ${(() => { try { return parseAssetAmount(maxOrderInput, assetSymbol).toString() } catch { return '0' } })()} -AllowedContracts ${allowedContract}`
    : ''

  return (
    <form className="sa-section" onSubmit={onEnrollAccount}>
      <h4>1. Create passkey root key</h4>
      <p className="sp-field-hint">
        Your device creates a hardware-backed ES256 (secp256r1) passkey. Only the root passkey can add or revoke delegates or approve private offers.
      </p>
      <div className="sa-row">
        <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={onCreatePasskey}>
          <IconShieldCheck size={14} />
          {passkey ? 'Recreate passkey' : 'Create passkey'}
        </button>
        {passkey && <StatusBadge tone="pass">Passkey ready</StatusBadge>}
      </div>
      {passkey && (
        <Fingerprint label="Root passkey (secp256r1)" value={passkey.rootPubkeyHex} />
      )}

      <h4>2. Configure campaign policy</h4>
      <div className="sa-grid">
        <label className="sa-field">
          <span>Settlement asset</span>
          <select className="sp-input" value={assetSymbol} onChange={(e) => onAssetSymbolChange(e.target.value as AssetSymbol)}>
            <option value="XLM">XLM (Native SAC)</option>
            <option value="USDC">USDC (Testnet SAC)</option>
          </select>
        </label>
        <label className="sa-field">
          <span>Cumulative spend cap ({assetSymbol})</span>
          <input className="sp-input sp-mono" inputMode="decimal" value={capInput} onChange={(e) => onCapInputChange(e.target.value)} required />
        </label>
        <label className="sa-field">
          <span>Max per order ({assetSymbol})</span>
          <input className="sp-input sp-mono" inputMode="decimal" value={maxOrderInput} onChange={(e) => onMaxOrderInputChange(e.target.value)} required />
        </label>
        <label className="sa-field">
          <span>Expires (UTC)</span>
          <input className="sp-input" type="datetime-local" value={expiryInput} onChange={(e) => onExpiryInputChange(e.target.value)} required />
        </label>
      </div>
      <label className="sa-field">
        <span>Allowed checkout contract</span>
        <input className="sp-input sp-mono" value={allowedContract} onChange={(e) => onAllowedContractChange(e.target.value)} required />
      </label>

      {deployCmd && (
        <details className="sa-field">
          <summary className="sp-field-hint" style={{ cursor: 'pointer' }}>CLI deploy command (advanced)</summary>
          <code className="sa-code-cmd sp-mono">{deployCmd}</code>
        </details>
      )}

      <div className="sa-row">
        <button
          type="button"
          className="fc-btn fc-btn-primary fc-btn-sm"
          disabled={busy || !passkey || !hasWallet}
          onClick={onDeployOnChain}
        >
          {hasWallet ? 'Deploy on Testnet' : 'Connect wallet to deploy'}
        </button>
      </div>

      <label className="sa-field">
        <span>Or enroll an already-deployed Testnet contract ID (C-address)</span>
        <input
          className="sp-input sp-mono"
          placeholder="C..."
          value={contractIdInput}
          onChange={(e) => onContractIdInputChange(e.target.value)}
          required
        />
      </label>

      <div className="sa-row">
        <button type="submit" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy || !passkey}>
          Enroll smart account
        </button>
      </div>
    </form>
  )
}
