import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { StrKey } from '@stemproof/stellar'
import {
  ActionDialog,
  Fingerprint,
  IconCheck,
  IconRefresh,
  IconShieldCheck,
  Spinner,
  StatusBadge,
} from '@stemproof/ui'
import {
  ARRANGEMENT_ASSETS,
  ARRANGEMENT_V4_PQ,
  TESTNET,
} from '../../../../packages/stellar/src/deployment'
import {
  describeSmartAccountError,
  normalizeDelegatePubkeyHex,
  readOnChainBudget,
  readOnChainDelegate,
  registerCampaignPasskey,
  type AgentSessionRecord,
  type PasskeyCredentialResult,
  type SmartAccountDelegateRecord,
  type SmartAccountRecord,
  type SmartAccountRole,
} from '../../../../packages/stellar/src/smartAccountWallet'
import {
  submitAddDelegate,
  submitDeploySmartAccount,
  submitRevokeDelegate,
} from '../../../../packages/stellar/src/smartAccountTx'
import { TESTNET_USDC } from '../../../../packages/stellar/src/assets'
import { db } from '../orders/db'
import { formatAssetAmount, parseAssetAmount, type AssetSymbol } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'
import { authorize, enc } from '../catalog/api'
import './campaign-smart-account.css'

const RIGHT_BITS = [
  [1, 'Distribute'],
  [2, 'Source handoff'],
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain'],
  [32, 'Mute'],
  [64, 'Recut'],
] as const

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function defaultExpiryInput(hoursFromNow = 72): string {
  return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString().slice(0, 16)
}

function formatUtc(iso: string): string {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : iso
}

function delegateBadge(d: SmartAccountDelegateRecord): { label: string; tone: 'pass' | 'fail' | 'warn' } {
  if (!d.active || d.revokedAt) return { label: 'Revoked', tone: 'fail' }
  if (Date.parse(d.expiresAt) <= Date.now()) return { label: 'Expired', tone: 'warn' }
  return { label: 'Active', tone: 'pass' }
}

function rightsNames(mask: number): string {
  const active = RIGHT_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, name]) => name)
  return active.length > 0 ? active.join(', ') : 'Any granted flags'
}

export function CampaignSmartAccountDialog({
  campaignId,
  campaignLabel,
}: {
  campaignId: string
  campaignLabel: string
}) {
  const { wallet, activeSmartAccount, setActiveSmartAccount, clearActiveSmartAccount } = useWallet()
  const [account, setAccount] = useState<SmartAccountRecord>()
  const [passkey, setPasskey] = useState<PasskeyCredentialResult>()
  const [assetSymbol, setAssetSymbol] = useState<AssetSymbol>('XLM')
  const [capInput, setCapInput] = useState('15')
  const [maxOrderInput, setMaxOrderInput] = useState('10')
  const [expiryInput, setExpiryInput] = useState(() => defaultExpiryInput(168))
  const [allowedContract, setAllowedContract] = useState<string>(ARRANGEMENT_ASSETS.checkout)
  const [contractIdInput, setContractIdInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  // Delegate form state
  const [delegatePubkey, setDelegatePubkey] = useState('')
  const [delegateRole, setDelegateRole] = useState<SmartAccountRole>('supervisor_agent')
  const [delCapInput, setDelCapInput] = useState('15')
  const [delMaxInput, setDelMaxInput] = useState('10')
  const [delExpiryInput, setDelExpiryInput] = useState(() => defaultExpiryInput(72))
  const [rightsMask, setRightsMask] = useState(1)
  const [requireHumanForPrivate, setRequireHumanForPrivate] = useState(true)
  const [revokeConfirmId, setRevokeConfirmId] = useState<string | null>(null)

  const reloadLocal = useCallback(async () => {
    const matches = await db.smartAccounts
      .where('campaignId')
      .equals(campaignId)
      .filter((r) => r.networkId === TESTNET.networkId)
      .toArray()
    const current = matches.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
    setAccount(current)
  }, [campaignId])

  useEffect(() => {
    void reloadLocal()
  }, [reloadLocal])

  const assetContract = assetSymbol === 'USDC' ? TESTNET_USDC.contractId : TESTNET.nativeSac

  async function handleCreatePasskey() {
    setBusy(true)
    setError('')
    setStatus('Creating WebAuthn passkey (secp256r1)…')
    try {
      const created = await registerCampaignPasskey({ campaignId, campaignLabel })
      setPasskey(created)
      setStatus('Passkey created. Deploy the smart account contract or enroll an existing Testnet C-address below.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Passkey registration failed.')
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeployOnChain() {
    if (!wallet) {
      setError('Connect a Testnet wallet to deploy this smart account directly from the browser.')
      return
    }
    if (!passkey) {
      setError('Create a WebAuthn passkey first.')
      return
    }
    setBusy(true)
    setError('')
    setStatus('Preparing Testnet deployment…')
    try {
      const capUnits = parseAssetAmount(capInput.trim(), assetSymbol)
      const maxUnits = parseAssetAmount(maxOrderInput.trim(), assetSymbol)
      if (capUnits <= 0n || maxUnits <= 0n || maxUnits > capUnits) {
        throw new Error('Spend limits must be positive and max per order cannot exceed cap.')
      }
      const expiresMs = Date.parse(expiryInput + 'Z')
      if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
        throw new Error('Choose a future UTC expiry date.')
      }
      const deployCampaignHex = /^[a-f0-9]{64}$/.test(campaignId)
        ? campaignId
        : /^[a-f0-9]{64}-[a-f0-9]{64}$/.test(campaignId)
          ? campaignId.slice(0, 64)
          : await sha256Hex(campaignId)
      const deployed = await submitDeploySmartAccount(
        wallet,
        {
          rootPubkeyHex: passkey.rootPubkeyHex,
          credentialId: passkey.credentialId,
          campaignIdHex: deployCampaignHex,
          expiresAtSec: BigInt(Math.floor(expiresMs / 1000)),
          assetContractId: assetContract,
          budgetCap: capUnits,
          maxPerOrder: maxUnits,
          allowedContracts: [allowedContract.trim()],
        },
        ARRANGEMENT_V4_PQ,
        setStatus,
      )
      setContractIdInput(deployed.contractId)
      const record: SmartAccountRecord = {
        contractId: deployed.contractId,
        networkId: TESTNET.networkId,
        campaignId,
        campaignLabel,
        credentialId: passkey.credentialId,
        rootPubkeyHex: passkey.rootPubkeyHex,
        asset: assetContract,
        assetSymbol,
        budgetCap: capUnits.toString(),
        maxPerOrder: maxUnits.toString(),
        spent: '0',
        allowedContracts: [allowedContract.trim()],
        expiresAt: new Date(expiresMs).toISOString(),
        status: 'active',
        delegates: [],
        deployTxHash: deployed.txHash,
        createdAt: new Date().toISOString(),
      }
      await db.smartAccounts.put(record)
      setAccount(record)
      setActiveSmartAccount({
        contractId: record.contractId,
        campaignId: record.campaignId,
        campaignLabel,
        assetSymbol: record.assetSymbol,
        spent: record.spent,
        budgetCap: record.budgetCap,
        maxPerOrder: record.maxPerOrder,
        expiresAt: record.expiresAt,
      })
      setStatus(`Deployed smart account ${deployed.contractId.slice(0, 8)}… at ledger ${deployed.ledger}.`)
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Deployment failed.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function handleEnrollAccount(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setStatus('Validating campaign smart account settings…')
    try {
      if (!passkey) throw new Error('Create a WebAuthn passkey first.')
      const trimmedContract = contractIdInput.trim()
      if (!StrKey.isValidContract(trimmedContract)) {
        throw new Error('Enter the deployed Testnet smart-account contract ID (C-address).')
      }
      if (!StrKey.isValidContract(allowedContract.trim())) {
        throw new Error('Enter a valid allowed checkout contract ID (C-address).')
      }
      const capUnits = parseAssetAmount(capInput.trim(), assetSymbol)
      const maxUnits = parseAssetAmount(maxOrderInput.trim(), assetSymbol)
      if (capUnits <= 0n || maxUnits <= 0n) throw new Error('Spend limits must be greater than zero.')
      if (maxUnits > capUnits) throw new Error('Max per order cannot exceed cumulative campaign cap.')
      const expiresMs = Date.parse(expiryInput + 'Z')
      if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
        throw new Error('Choose a future UTC expiry date.')
      }

      let spentUnits = 0n
      if (navigator.onLine) {
        setStatus('Reading on-chain budget from Stellar Testnet…')
        const onChain = await readOnChainBudget(trimmedContract, assetContract, ARRANGEMENT_V4_PQ)
        if (!onChain) {
          throw new Error('On-chain get_budget readback returned empty for this contract and asset.')
        }
        spentUnits = onChain.spent
      }

      const record: SmartAccountRecord = {
        contractId: trimmedContract,
        networkId: TESTNET.networkId,
        campaignId,
        campaignLabel,
        credentialId: passkey.credentialId,
        rootPubkeyHex: passkey.rootPubkeyHex,
        asset: assetContract,
        assetSymbol,
        budgetCap: capUnits.toString(),
        maxPerOrder: maxUnits.toString(),
        spent: spentUnits.toString(),
        allowedContracts: [allowedContract.trim()],
        expiresAt: new Date(expiresMs).toISOString(),
        status: 'active',
        delegates: [],
        createdAt: new Date().toISOString(),
      }

      await db.smartAccounts.put(record)

      if (wallet && navigator.onLine) {
        setStatus('Syncing smart account metadata with workspace service…')
        const syncCampaignId = /^[a-f0-9]{64}$/.test(record.campaignId)
          ? record.campaignId
          : await sha256Hex(record.campaignId)
        const payloadDigest = await sha256Hex(
          `${record.contractId}:${syncCampaignId}:${record.rootPubkeyHex}:${record.asset}:${record.budgetCap}:${record.maxPerOrder}:${record.expiresAt}`,
        )
        const auth = await authorize(wallet, 'register_smart_account', record.contractId, {
          api: '/api/v4/',
          deployment: ARRANGEMENT_V4_PQ,
          payloadDigest,
        })
        const res = await fetch('/api/v4/smart-accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: enc({
            contractId: record.contractId,
            ownerWallet: wallet.account,
            campaignId: syncCampaignId,
            ownerPasskeyId: record.credentialId,
            rootPubkeyHex: record.rootPubkeyHex,
            asset: record.asset,
            budgetCap: record.budgetCap,
            maxPerOrder: record.maxPerOrder,
            expiresAt: record.expiresAt,
            nonceId: auth.nonceId,
            authSignature: auth.signature,
          }),
        })
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null
          setStatus(`Saved locally. Backend sync returned ${res.status}: ${body?.error ?? 'check service logs'}.`)
        } else {
          setStatus('Campaign smart account enrolled and verified on-chain.')
        }
      } else {
        setStatus('Campaign smart account saved locally.')
      }

      setAccount(record)
      setActiveSmartAccount({
        contractId: record.contractId,
        campaignId: record.campaignId,
        campaignLabel,
        assetSymbol: record.assetSymbol,
        spent: record.spent,
        budgetCap: record.budgetCap,
        maxPerOrder: record.maxPerOrder,
        expiresAt: record.expiresAt,
      })
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Could not enroll smart account.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function handleRefreshOnChain() {
    if (!account) return
    setBusy(true)
    setError('')
    setStatus('Refreshing live budget and delegates from Stellar Testnet…')
    try {
      const budget = await readOnChainBudget(account.contractId, account.asset, ARRANGEMENT_V4_PQ)
      const nextDelegates = await Promise.all(
        account.delegates.map(async (d) => {
          const chainDel = await readOnChainDelegate(account.contractId, d.delegatePubkey, ARRANGEMENT_V4_PQ).catch(() => null)
          if (!chainDel) return d
          return {
            ...d,
            active: chainDel.active,
            spent: chainDel.spent.toString(),
            nonce: Number(chainDel.nonce),
            revokedAt: chainDel.active ? d.revokedAt : (d.revokedAt ?? new Date().toISOString()),
          }
        }),
      )
      const updated: SmartAccountRecord = {
        ...account,
        spent: budget ? budget.spent.toString() : account.spent,
        budgetCap: budget ? budget.cap.toString() : account.budgetCap,
        maxPerOrder: budget ? budget.maxPerOrder.toString() : account.maxPerOrder,
        delegates: nextDelegates,
        status: Date.parse(account.expiresAt) <= Date.now() ? 'expired' : account.status,
      }
      await db.smartAccounts.put(updated)
      setAccount(updated)
      if (activeSmartAccount?.contractId === updated.contractId) {
        setActiveSmartAccount({
          contractId: updated.contractId,
          campaignId: updated.campaignId,
          campaignLabel,
          assetSymbol: updated.assetSymbol,
          spent: updated.spent,
          budgetCap: updated.budgetCap,
          maxPerOrder: updated.maxPerOrder,
          expiresAt: updated.expiresAt,
        })
      }
      setStatus('On-chain state refreshed.')
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'On-chain readback failed.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function handleAddDelegate(e: FormEvent) {
    e.preventDefault()
    if (!account) return
    setBusy(true)
    setError('')
    setStatus('Adding delegate grant…')
    try {
      const normalizedKey = normalizeDelegatePubkeyHex(delegatePubkey)
      const capUnits = parseAssetAmount(delCapInput.trim(), account.assetSymbol)
      const maxUnits = parseAssetAmount(delMaxInput.trim(), account.assetSymbol)
      if (capUnits <= 0n || maxUnits <= 0n) throw new Error('Delegate spend limits must be greater than zero.')
      if (maxUnits > capUnits) throw new Error('Delegate max per order cannot exceed delegate cap.')
      const expiresMs = Date.parse(delExpiryInput + 'Z')
      if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
        throw new Error('Choose a future UTC expiry for the delegate.')
      }
      if (expiresMs > Date.parse(account.expiresAt)) {
        throw new Error('Delegate expiry cannot exceed the campaign smart account expiry.')
      }
      const expiresIso = new Date(expiresMs).toISOString()

      let id: string = crypto.randomUUID()
      let onChainTxHash: string | null = null
      if (wallet && navigator.onLine && wallet.signContractTx) {
        try {
          const submitted = await submitAddDelegate(
            wallet,
            {
              smartAccountId: account.contractId,
              credentialId: account.credentialId,
              delegatePubkey: normalizedKey,
              role: delegateRole,
              maxPerOrder: maxUnits,
              budgetCap: capUnits,
              expiresAtSec: BigInt(Math.floor(expiresMs / 1000)),
              requiredRightsMask: rightsMask,
              humanApprovalRequiredForPrivate: requireHumanForPrivate,
            },
            ARRANGEMENT_V4_PQ,
            setStatus,
          )
          onChainTxHash = submitted.txHash
        } catch (err) {
          setStatus(`On-chain add_delegate was not completed (${err instanceof Error ? err.message : 'cancelled'}). Saving draft locally.`)
        }
      }
      if (wallet && navigator.onLine) {
        const payloadDigest = await sha256Hex(
          `${account.contractId}:${normalizedKey}:${delegateRole}:${capUnits}:${maxUnits}:${rightsMask}:${expiresIso}`,
        )
        const auth = await authorize(wallet, 'add_delegate', account.contractId, {
          api: '/api/v4/',
          deployment: ARRANGEMENT_V4_PQ,
          payloadDigest,
        })
        const res = await fetch(`/api/v4/smart-accounts/${encodeURIComponent(account.contractId)}/delegates`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: enc({
            ownerWallet: wallet.account,
            delegatePubkey: normalizedKey,
            role: delegateRole,
            maxPerOrder: maxUnits.toString(),
            budgetCap: capUnits.toString(),
            requiredRightsMask: rightsMask,
            humanApprovalRequiredForPrivate: requireHumanForPrivate,
            expiresAt: expiresIso,
            nonceId: auth.nonceId,
            authSignature: auth.signature,
          }),
        })
        if (res.ok) {
          const body = (await res.json()) as { id: string }
          id = body.id
        } else {
          const body = (await res.json().catch(() => null)) as { error?: string } | null
          setStatus(`Saved locally. On-chain backend check returned ${res.status}: ${body?.error ?? 'pending on-chain add_delegate'}.`)
        }
      }

      const nextDelegate: SmartAccountDelegateRecord = {
        id,
        smartAccount: account.contractId,
        delegatePubkey: normalizedKey,
        role: delegateRole,
        maxPerOrder: maxUnits.toString(),
        budgetCap: capUnits.toString(),
        spent: '0',
        requiredRightsMask: rightsMask,
        expiresAt: expiresIso,
        humanApprovalRequiredForPrivate: requireHumanForPrivate,
        nonce: 0,
        active: true,
        revokedAt: null,
        txHash: onChainTxHash,
        createdAt: new Date().toISOString(),
      }
      const updated: SmartAccountRecord = {
        ...account,
        delegates: [nextDelegate, ...account.delegates],
      }
      await db.smartAccounts.put(updated)
      if (delegateRole === 'supervisor_agent') {
        const session: AgentSessionRecord = {
          sessionId: id,
          networkId: account.networkId,
          smartAccount: account.contractId,
          delegateId: id,
          delegatePubkey: normalizedKey,
          maxPerOrder: maxUnits.toString(),
          remainingCap: capUnits.toString(),
          requiredRightsMask: rightsMask,
          expiresAt: expiresIso,
          active: true,
          createdAt: new Date().toISOString(),
        }
        await db.agentSessions.put(session)
      }
      setAccount(updated)
      setDelegatePubkey('')
      setStatus((prev) => prev || 'Delegate added. Run add_delegate on-chain with your passkey to activate.')
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Could not add delegate.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function handleRevokeDelegate(delegate: SmartAccountDelegateRecord) {
    if (!account) return
    setBusy(true)
    setError('')
    setStatus('Revoking delegate…')
    try {
      let revokedAt = new Date().toISOString()
      if (wallet && navigator.onLine && wallet.signContractTx) {
        try {
          await submitRevokeDelegate(
            wallet,
            {
              smartAccountId: account.contractId,
              credentialId: account.credentialId,
              delegatePubkey: delegate.delegatePubkey,
            },
            ARRANGEMENT_V4_PQ,
            setStatus,
          )
        } catch (err) {
          setStatus(`On-chain revoke_delegate was not completed (${err instanceof Error ? err.message : 'cancelled'}). Marking revoked locally.`)
        }
      }
      if (wallet && navigator.onLine) {
        const payloadDigest = await sha256Hex(`${account.contractId}:${delegate.id}:revoke`)
        const auth = await authorize(wallet, 'revoke_delegate', delegate.id, {
          api: '/api/v4/',
          deployment: ARRANGEMENT_V4_PQ,
          payloadDigest,
        })
        const res = await fetch(
          `/api/v4/smart-accounts/${encodeURIComponent(account.contractId)}/delegates/${encodeURIComponent(delegate.id)}/revoke`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: enc({
              ownerWallet: wallet.account,
              nonceId: auth.nonceId,
              authSignature: auth.signature,
            }),
          },
        )
        if (res.ok) {
          const body = (await res.json()) as { revokedAt?: string }
          revokedAt = body.revokedAt ?? revokedAt
        } else {
          const body = (await res.json().catch(() => null)) as { error?: string } | null
          setStatus(`Marked revoked locally. Backend check returned ${res.status}: ${body?.error ?? 'confirm on-chain revoke_delegate'}.`)
        }
      }
      const updated: SmartAccountRecord = {
        ...account,
        delegates: account.delegates.map((d) =>
          d.id === delegate.id ? { ...d, active: false, revokedAt } : d,
        ),
      }
      await db.smartAccounts.put(updated)
      const session = await db.agentSessions.get(delegate.id)
      if (session) {
        await db.agentSessions.put({ ...session, active: false })
      }
      setAccount(updated)
      setRevokeConfirmId(null)
      setStatus((prev) => prev || 'Delegate revoked.')
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Revocation failed.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  const spentBig = account ? BigInt(account.spent) : 0n
  const capBig = account ? BigInt(account.budgetCap) : 1n
  const meterPct = capBig > 0n ? Math.min(100, Math.round((Number(spentBig) / Number(capBig)) * 100)) : 0
  const isOver = account ? spentBig > capBig : false
  const isConnected = activeSmartAccount?.contractId === account?.contractId && Boolean(account)
  const campaignIdHex = /^[a-f0-9]{64}$/.test(campaignId)
    ? campaignId
    : /^[a-f0-9]{64}-[a-f0-9]{64}$/.test(campaignId)
      ? campaignId.slice(0, 64)
      : campaignId
  const deployCmd = passkey
    ? `pwsh -File scripts/deploy-smart-account.ps1 -RootPasskeyHex ${passkey.rootPubkeyHex} -CredentialIdBase64Url ${passkey.credentialId} -CampaignIdHex ${campaignIdHex} -ExpiresAtUtc ${Math.floor(Date.parse(expiryInput + 'Z') / 1000)} -AssetContractId ${assetContract} -BudgetCapUnits ${(() => { try { return parseAssetAmount(capInput, assetSymbol).toString() } catch { return '0' } })()} -MaxPerOrderUnits ${(() => { try { return parseAssetAmount(maxOrderInput, assetSymbol).toString() } catch { return '0' } })()} -AllowedContracts ${allowedContract}`
    : ''

  return (
    <ActionDialog
      wide
      label={account ? `Passkey ${formatAssetAmount(account.spent, account.assetSymbol)}/${formatAssetAmount(account.budgetCap, account.assetSymbol)}` : 'Passkey account'}
      title="Campaign smart account (CAP-0071)"
      description={`WebAuthn secp256r1 passkey root auth, spend caps, and revocable delegates for ${campaignLabel}.`}
    >
      <div className="sa-dialog">
        {status && (
          <p className="sa-status" role="status">
            {busy && <Spinner size={14} />}
            <span>{status}</span>
          </p>
        )}
        {error && (
          <p className="sp-alert sp-alert-fail" role="alert">
            {error}
          </p>
        )}

        {!account ? (
          <form className="sa-section" onSubmit={(e) => void handleEnrollAccount(e)}>
            <h4>1. Create passkey root key</h4>
            <p className="sp-field-hint">
              Your device creates a hardware-backed ES256 (secp256r1) passkey. Only the root passkey can add or revoke delegates or approve private offers.
            </p>
            <div className="sa-row">
              <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => void handleCreatePasskey()}>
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
                <select className="sp-input" value={assetSymbol} onChange={(e) => setAssetSymbol(e.target.value as AssetSymbol)}>
                  <option value="XLM">XLM (Native SAC)</option>
                  <option value="USDC">USDC (Testnet SAC)</option>
                </select>
              </label>
              <label className="sa-field">
                <span>Cumulative spend cap ({assetSymbol})</span>
                <input className="sp-input sp-mono" inputMode="decimal" value={capInput} onChange={(e) => setCapInput(e.target.value)} required />
              </label>
              <label className="sa-field">
                <span>Max per order ({assetSymbol})</span>
                <input className="sp-input sp-mono" inputMode="decimal" value={maxOrderInput} onChange={(e) => setMaxOrderInput(e.target.value)} required />
              </label>
              <label className="sa-field">
                <span>Expires (UTC)</span>
                <input className="sp-input" type="datetime-local" value={expiryInput} onChange={(e) => setExpiryInput(e.target.value)} required />
              </label>
            </div>
            <label className="sa-field">
              <span>Allowed checkout contract</span>
              <input className="sp-input sp-mono" value={allowedContract} onChange={(e) => setAllowedContract(e.target.value)} required />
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
                disabled={busy || !passkey || !wallet}
                onClick={() => void handleDeployOnChain()}
              >
                {wallet ? 'Deploy on Testnet' : 'Connect wallet to deploy'}
              </button>
            </div>

            <label className="sa-field">
              <span>Or enroll an already-deployed Testnet contract ID (C-address)</span>
              <input
                className="sp-input sp-mono"
                placeholder="C..."
                value={contractIdInput}
                onChange={(e) => setContractIdInput(e.target.value)}
                required
              />
            </label>

            <div className="sa-row">
              <button type="submit" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy || !passkey}>
                Enroll smart account
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="sa-summary">
              <div className="sa-summary-head">
                <div className="sa-row">
                  <StatusBadge tone={isOver ? 'fail' : Date.parse(account.expiresAt) <= Date.now() ? 'warn' : 'pass'}>
                    {isOver ? 'Cap exceeded' : Date.parse(account.expiresAt) <= Date.now() ? 'Expired' : 'Active'}
                  </StatusBadge>
                  <span className="sa-pill sp-mono">{account.assetSymbol}</span>
                </div>
                <div className="sa-row">
                  <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => void handleRefreshOnChain()}>
                    <IconRefresh size={13} />
                    Refresh on-chain
                  </button>
                  <button
                    type="button"
                    className={isConnected ? 'fc-btn fc-btn-secondary fc-btn-sm' : 'fc-btn fc-btn-primary fc-btn-sm'}
                    onClick={() => {
                      if (isConnected) {
                        clearActiveSmartAccount()
                      } else {
                        setActiveSmartAccount({
                          contractId: account.contractId,
                          campaignId: account.campaignId,
                          campaignLabel,
                          assetSymbol: account.assetSymbol,
                          spent: account.spent,
                          budgetCap: account.budgetCap,
                          maxPerOrder: account.maxPerOrder,
                          expiresAt: account.expiresAt,
                        })
                      }
                    }}
                  >
                    {isConnected ? (
                      <>
                        <IconCheck size={13} />
                        Active for checkout
                      </>
                    ) : (
                      'Use for checkout'
                    )}
                  </button>
                </div>
              </div>
              <Fingerprint label="Smart account contract" value={account.contractId} />
              <div>
                <div className="sa-summary-head">
                  <strong className="sp-mono">
                    {formatAssetAmount(account.spent, account.assetSymbol)} / {formatAssetAmount(account.budgetCap, account.assetSymbol)} {account.assetSymbol}
                  </strong>
                  <span className="sp-field-hint">
                    Max {formatAssetAmount(account.maxPerOrder, account.assetSymbol)} {account.assetSymbol} / order · Expires {formatUtc(account.expiresAt)}
                  </span>
                </div>
                <div className="sa-meter" data-over={String(isOver)} aria-label="On-chain campaign spend meter">
                  <span style={{ width: `${meterPct}%` }} />
                </div>
              </div>
            </div>

            <form className="sa-section" onSubmit={(e) => void handleAddDelegate(e)}>
              <h4>Add delegate (Editor or Supervisor agent)</h4>
              <div className="sa-grid">
                <label className="sa-field">
                  <span>Delegate public key (G-address or hex)</span>
                  <input
                    className="sp-input sp-mono"
                    placeholder="G... or 64 hex chars"
                    value={delegatePubkey}
                    onChange={(e) => setDelegatePubkey(e.target.value)}
                    required
                  />
                </label>
                <label className="sa-field">
                  <span>Role</span>
                  <select className="sp-input" value={delegateRole} onChange={(e) => setDelegateRole(e.target.value as SmartAccountRole)}>
                    <option value="supervisor_agent">Supervisor agent (x402)</option>
                    <option value="editor">Editor</option>
                  </select>
                </label>
                <label className="sa-field">
                  <span>Delegate cap ({account.assetSymbol})</span>
                  <input className="sp-input sp-mono" inputMode="decimal" value={delCapInput} onChange={(e) => setDelCapInput(e.target.value)} required />
                </label>
                <label className="sa-field">
                  <span>Max per order ({account.assetSymbol})</span>
                  <input className="sp-input sp-mono" inputMode="decimal" value={delMaxInput} onChange={(e) => setDelMaxInput(e.target.value)} required />
                </label>
                <label className="sa-field">
                  <span>Expires (UTC)</span>
                  <input className="sp-input" type="datetime-local" value={delExpiryInput} onChange={(e) => setDelExpiryInput(e.target.value)} required />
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
                        onChange={(e) => {
                          setRightsMask((prev) => (e.target.checked ? prev | bit : prev & ~bit))
                        }}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>
              <label className="sa-check">
                <input
                  type="checkbox"
                  checked={requireHumanForPrivate}
                  onChange={(e) => setRequireHumanForPrivate(e.target.checked)}
                />
                <span>Require root passkey approval for private offers</span>
              </label>
              <div className="sa-row">
                <button type="submit" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy}>
                  Add delegate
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
                            <strong>{d.role === 'supervisor_agent' ? 'Supervisor agent' : 'Editor'}</strong>
                            <code className="sp-mono">{d.delegatePubkey.slice(0, 8)}…{d.delegatePubkey.slice(-6)}</code>
                          </div>
                          {d.active && !d.revokedAt && (
                            confirming ? (
                              <div className="sa-row">
                                <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => setRevokeConfirmId(null)}>
                                  Cancel
                                </button>
                                <button type="button" className="fc-btn fc-btn-primary fc-btn-sm" disabled={busy} onClick={() => void handleRevokeDelegate(d)}>
                                  Confirm revoke
                                </button>
                              </div>
                            ) : (
                              <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" disabled={busy} onClick={() => setRevokeConfirmId(d.id)}>
                                Revoke
                              </button>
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
        )}
      </div>
    </ActionDialog>
  )
}
