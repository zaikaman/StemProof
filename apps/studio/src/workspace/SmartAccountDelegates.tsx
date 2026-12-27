import type { FormEvent } from 'react'
import { Fingerprint, StatusBadge } from '@stemproof/ui'
import type {
  SmartAccountDelegateRecord,
  SmartAccountRecord,
  SmartAccountRole,
} from '../../../../packages/stellar/src/smartAccountWallet'
import { formatAssetAmount } from '../orders/money'
import { delegateBadge, formatUtc, RIGHT_BITS, rightsNames } from './smartAccountFormat'

export function SmartAccountDelegates({
  account,
  busy,
  hasWallet,
  localSignerKeys,
  delegatePubkey,
  delegateRole,
  delCapInput,
  delMaxInput,
  delExpiryInput,
  rightsMask,
  requireHumanForPrivate,
  revokeConfirmId,
  onDelegatePubkeyChange,
  onDelegateRoleChange,
  onDelCapInputChange,
  onDelMaxInputChange,
  onDelExpiryInputChange,
  onToggleRightBit,
  onRequireHumanForPrivateChange,
  onRevokeConfirmIdChange,
  onAddDelegate,
  onAuthorizeDraftDelegate,
  onRevokeDelegate,
}: {
  account: SmartAccountRecord
  busy: boolean
  hasWallet: boolean
  localSignerKeys: Set<string>
  delegatePubkey: string
  delegateRole: SmartAccountRole
  delCapInput: string
  delMaxInput: string
  delExpiryInput: string
  rightsMask: number
  requireHumanForPrivate: boolean
  revokeConfirmId: string | null
  onDelegatePubkeyChange: (value: string) => void
  onDelegateRoleChange: (value: SmartAccountRole) => void
  onDelCapInputChange: (value: string) => void
  onDelMaxInputChange: (value: string) => void
  onDelExpiryInputChange: (value: string) => void
  onToggleRightBit: (bit: number, checked: boolean) => void
  onRequireHumanForPrivateChange: (checked: boolean) => void
  onRevokeConfirmIdChange: (id: string | null) => void
  onAddDelegate: (e: FormEvent) => void
  onAuthorizeDraftDelegate: (delegate: SmartAccountDelegateRecord) => void
  onRevokeDelegate: (delegate: SmartAccountDelegateRecord) => void
}) {
  return (
    <>
      <form className="sa-section" onSubmit={onAddDelegate}>
        <h4>Add delegate (Editor or Supervisor agent)</h4>
        <div className="sa-grid">
          <label className="sa-field sa-field-wide">
            <span>Delegate public key (optional)</span>
            <input
              className="sp-input sp-mono"
              placeholder="Auto-generate browser key, or paste G..."
              value={delegatePubkey}
              onChange={(e) => onDelegatePubkeyChange(e.target.value)}
            />
          </label>
          <label className="sa-field">
            <span>Role</span>
            <select className="sp-input" value={delegateRole} onChange={(e) => onDelegateRoleChange(e.target.value as SmartAccountRole)}>
              <option value="supervisor_agent">Supervisor agent (x402)</option>
              <option value="editor">Editor</option>
            </select>
          </label>
          <label className="sa-field">
            <span>Delegate cap ({account.assetSymbol})</span>
            <input className="sp-input sp-mono" inputMode="decimal" value={delCapInput} onChange={(e) => onDelCapInputChange(e.target.value)} required />
          </label>
          <label className="sa-field">
            <span>Max per order ({account.assetSymbol})</span>
            <input className="sp-input sp-mono" inputMode="decimal" value={delMaxInput} onChange={(e) => onDelMaxInputChange(e.target.value)} required />
          </label>
          <label className="sa-field">
            <span>Expires (UTC)</span>
            <input className="sp-input" type="datetime-local" value={delExpiryInput} onChange={(e) => onDelExpiryInputChange(e.target.value)} required />
          </label>
        </div>
        <div className="sa-field">
          <span>Required rights mask</span>
          <div className="sa-rights-grid">
            {RIGHT_BITS.map(([bit, label]) => (
              <label className="sa-check" key={bit}>
                <input
                  type="checkbox"
                  checked={(rightsMask & bit) !== 0}
                  onChange={(e) => onToggleRightBit(bit, e.target.checked)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="sa-actions-bar">
          <label className="sa-check">
            <input
              type="checkbox"
              checked={requireHumanForPrivate}
              onChange={(e) => onRequireHumanForPrivateChange(e.target.checked)}
            />
            <span>Require root passkey approval for private offers</span>
          </label>
          <button type="submit" className="fc-btn fc-btn-primary fc-btn-sm" disabled={busy}>
            {delegatePubkey.trim() ? 'Add delegate' : 'Create & add delegate'}
          </button>
        </div>
      </form>

      <div className="sa-section">
        <h4>Delegates ({account.delegates.length})</h4>
        {account.delegates.length === 0 ? (
          <p className="sp-field-hint">No delegates registered yet.</p>
        ) : (
          <ul className="sa-delegates">
            {account.delegates.map((d) => {
              const badge = delegateBadge(d)
              const confirming = revokeConfirmId === d.id
              return (
                <li className="sa-delegate-row" key={d.id}>
                  <div className="sa-delegate-head">
                    <div className="sa-row">
                      <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                      {localSignerKeys.has(d.delegatePubkey.toLowerCase()) && (
                        <StatusBadge tone="neutral">Browser signer</StatusBadge>
                      )}
                      <strong>{d.role === 'supervisor_agent' ? 'Supervisor agent' : 'Editor'}</strong>
                      <Fingerprint label="Delegate public key" value={d.delegatePubkey} />
                    </div>
                    {!d.revokedAt && (
                      confirming ? (
                        <div className="sa-row">
                          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => onRevokeConfirmIdChange(null)}>
                            Cancel
                          </button>
                          <button type="button" className="fc-btn fc-btn-primary fc-btn-sm" disabled={busy} onClick={() => onRevokeDelegate(d)}>
                            Confirm revoke
                          </button>
                        </div>
                      ) : (
                        <div className="sa-row">
                          {!d.active && !d.revocationPending && (
                            <button
                              type="button"
                              className="fc-btn fc-btn-primary fc-btn-sm"
                              disabled={busy || !hasWallet || Date.parse(d.expiresAt) <= Date.now()}
                              onClick={() => onAuthorizeDraftDelegate(d)}
                            >
                              Authorize on-chain
                            </button>
                          )}
                          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => onRevokeConfirmIdChange(d.id)}>
                            {d.revocationPending ? 'Retry revocation' : 'Revoke'}
                          </button>
                        </div>
                      )
                    )}
                  </div>
                  <div className="sa-delegate-meta">
                    <span>
                      Spent {formatAssetAmount(d.spent, account.assetSymbol)} / {formatAssetAmount(d.budgetCap, account.assetSymbol)} {account.assetSymbol}
                    </span>
                    <span>Max {formatAssetAmount(d.maxPerOrder, account.assetSymbol)} / order</span>
                    <span>Rights: {rightsNames(d.requiredRightsMask)}</span>
                    <span>{d.humanApprovalRequiredForPrivate ? 'Private offers locked' : 'Private offers allowed'}</span>
                    <span>Expires {formatUtc(d.expiresAt)}</span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </>
  )
}
