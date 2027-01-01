import { useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { liveQuery } from 'dexie'
import { StrKey } from '@stemproof/stellar'
import {
  ActionDialog,
  Fingerprint,
  IconCheck,
  IconRefresh,
  Spinner,
  StatusBadge,
} from '@stemproof/ui'
import { CATALOG, TESTNET } from '../../../../packages/stellar/src/deployment'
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
  isContractAllowed,
  readOnChainBalance,
  submitAddDelegate,
  submitDeploySmartAccount,
  submitFundSmartAccount,
  submitRevokeDelegate,
} from '../../../../packages/stellar/src/smartAccountTx'
import {
  deleteDelegateKey,
  generateDelegateKeypair,
  hasDelegateKey,
} from '../../../../packages/stellar/src/delegateKeystore'
import { TESTNET_USDC } from '../../../../packages/stellar/src/assets'
import { db } from '../orders/db'
import { available } from './budgetSync'
import { formatAssetAmount, parseAssetAmount, type AssetSymbol } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'
import { Context } from '../supervisor/state'
import {
  cancelPendingCheckout,
  fetchAgentProcurements,
  type ProcurementRecord,
} from '../supervisor/agentClient'
import {
  displayStemName,
  formatCheckoutExpiry,
  isChallengeExpired,
  isUnpaidChallenge,
} from '../supervisor/agentControlsFormat'
import { authorize, enc } from '../catalog/api'
import {
  ensureDelegateSynced,
  ensureSmartAccountSynced,
  reconcileSmartAccountWithBackend,
  type SyncResult,
} from './smartAccountSync'
import { defaultExpiryInput, formatUtc, sha256Hex } from './smartAccountFormat'
import { SmartAccountSetup } from './SmartAccountSetup'
import { SmartAccountDelegates } from './SmartAccountDelegates'
import './campaign-smart-account.css'

export function CampaignSmartAccountDialog({
  campaignId,
  campaignLabel,
}: {
  campaignId: string
  campaignLabel: string
}) {
  const { wallet, activeSmartAccount, setActiveSmartAccount, clearActiveSmartAccount } = useWallet()
  const agentPay = useContext(Context)?.agentPay
  const [account, setAccount] = useState<SmartAccountRecord>()
  const [passkey, setPasskey] = useState<PasskeyCredentialResult>()
  const [assetSymbol, setAssetSymbol] = useState<AssetSymbol>('XLM')
  const [capInput, setCapInput] = useState('15')
  const [maxOrderInput, setMaxOrderInput] = useState('10')
  const [expiryInput, setExpiryInput] = useState(() => defaultExpiryInput(168))
  const [allowedContract, setAllowedContract] = useState<string>(CATALOG.checkout)
  const [contractIdInput, setContractIdInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  const [delegatePubkey, setDelegatePubkey] = useState('')
  const [delegateRole, setDelegateRole] = useState<SmartAccountRole>('supervisor_agent')
  const [delCapInput, setDelCapInput] = useState('')
  const [delMaxInput, setDelMaxInput] = useState('')
  const [delExpiryInput, setDelExpiryInput] = useState(() => defaultExpiryInput(72))
  const [rightsMask, setRightsMask] = useState(1)
  const [requireHumanForPrivate, setRequireHumanForPrivate] = useState(true)
  const [revokeConfirmId, setRevokeConfirmId] = useState<string | null>(null)
  const [localSignerKeys, setLocalSignerKeys] = useState<Set<string>>(() => new Set())
  const [onChainBalance, setOnChainBalance] = useState<bigint | null>(null)
  const [v4SaAllowed, setV4SaAllowed] = useState<boolean | null>(null)
  const [unpaidCheckouts, setUnpaidCheckouts] = useState<ProcurementRecord[]>([])
  const [hasLocalPendingTx, setHasLocalPendingTx] = useState(false)
  const [procRefresh, setProcRefresh] = useState(0)
  const [campaignIdHex, setCampaignIdHex] = useState<string>(() => (/^[a-f0-9]{64}$/.test(campaignId) ? campaignId : ''))

  useEffect(() => {
    if (/^[a-f0-9]{64}$/.test(campaignId)) {
      setCampaignIdHex(campaignId)
      return
    }
    let cancelled = false
    void sha256Hex(campaignId).then((hex) => {
      if (!cancelled) setCampaignIdHex(hex)
    })
    return () => {
      cancelled = true
    }
  }, [campaignId])

  const autoSyncKeyRef = useRef<string>('')
  const seededDelegateLimitsRef = useRef<string>('')

  useEffect(() => {
    if (!account) {
      seededDelegateLimitsRef.current = ''
      return
    }
    if (seededDelegateLimitsRef.current === account.contractId) return
    seededDelegateLimitsRef.current = account.contractId
    const remaining = available(account.budgetCap, account.spent)
    const accountMax = BigInt(account.maxPerOrder)
    const defaultMax = accountMax < remaining ? accountMax : remaining
    setDelCapInput(formatAssetAmount(remaining, account.assetSymbol))
    setDelMaxInput(formatAssetAmount(defaultMax, account.assetSymbol))
  }, [account])

  useEffect(() => {
    if (!account) {
      setLocalSignerKeys(new Set())
      setOnChainBalance(null)
      setV4SaAllowed(null)
      return
    }
    let cancelled = false
    void readOnChainBalance(account.contractId, account.asset, CATALOG)
      .then((bal) => {
        if (!cancelled) setOnChainBalance(bal)
      })
      .catch(() => {})
    void isContractAllowed(account.contractId, CATALOG.checkout, CATALOG)
      .then((ok) => {
        if (!cancelled) setV4SaAllowed(ok)
      })
      .catch(() => {})
    void Promise.all(
      account.delegates.map(async (d) => ((await hasDelegateKey(d.delegatePubkey)) ? d.delegatePubkey.toLowerCase() : null)),
    ).then((found) => {
      if (cancelled) return
      setLocalSignerKeys(new Set(found.filter((k): k is string => Boolean(k))))
    })
    return () => {
      cancelled = true
    }
  }, [account])

  useEffect(() => {
    const sub = liveQuery(() => db.smartAccounts.where('campaignId').equals(campaignId)
      .filter(r => r.networkId === TESTNET.networkId && (!r.ownerWallet || r.ownerWallet === wallet?.account))
      .toArray()).subscribe({
        next: matches => setAccount(matches.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]),
        error: () => setError('Could not load the campaign account.'),
      })
    return () => sub.unsubscribe()
  }, [campaignId, wallet?.account])

  useEffect(() => {
    if (!account || !wallet || !agentPay) return
    const activeDelegates = account.delegates.filter((d) => d.active && !d.revokedAt)
    const key = `${account.contractId}:${wallet.account}:${activeDelegates.map((d) => d.id).join(',')}`
    if (autoSyncKeyRef.current === key) return
    autoSyncKeyRef.current = key
    void reconcileSmartAccountWithBackend(wallet, account, agentPay).catch(() => {})
  }, [account, wallet, agentPay])

  const triggerProcRefresh = useCallback(() => setProcRefresh(n => n + 1), [])
  useEffect(() => {
    window.addEventListener('stemproof-budget-changed', triggerProcRefresh)
    return () => window.removeEventListener('stemproof-budget-changed', triggerProcRefresh)
  }, [triggerProcRefresh])

  useEffect(() => {
    if (!account || !wallet || !agentPay || account.delegates.length === 0) {
      setUnpaidCheckouts([])
      setHasLocalPendingTx(false)
      return
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    void Promise.all([
      fetchAgentProcurements(account.contractId, undefined, signal, agentPay).catch(() => [] as ProcurementRecord[]),
      db.pendingPayments.get(account.contractId).catch(() => undefined),
    ]).then(([rows, localPending]) => {
      if (controller.signal.aborted) return
      setUnpaidCheckouts(rows.filter(r => isUnpaidChallenge(r) && !isChallengeExpired(r.expiresAt)))
      setHasLocalPendingTx(Boolean(localPending))
    })
    return () => controller.abort()
  }, [account, wallet, agentPay, procRefresh])

  async function handleCancelCheckout(checkout: ProcurementRecord) {
    if (!agentPay) return
    setBusy(true)
    setError('')
    setStatus(`Canceling unpaid checkout ${checkout.procurementId.slice(0, 8)}…`)
    try {
      await cancelPendingCheckout(
        {
          procurementId: checkout.procurementId,
          smartAccount: checkout.smartAccount,
          note: 'Canceled unpaid checkout in Campaigns',
        },
        AbortSignal.timeout(10000),
        agentPay,
      )
      setUnpaidCheckouts(prev => prev.filter(item => item.procurementId !== checkout.procurementId))
      setStatus(`Unpaid checkout ${checkout.procurementId.slice(0, 8)}… canceled. Recordings are unlocked for retry.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel unpaid checkout.')
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  const assetContract = assetSymbol === 'USDC' ? TESTNET_USDC.contractId : TESTNET.nativeSac

  async function handleFundSmartAccount(amountUnits: bigint) {
    if (!account || !wallet || amountUnits <= 0n) return
    setBusy(true)
    setError('')
    setStatus(`Funding smart account with ${formatAssetAmount(amountUnits.toString(), account.assetSymbol)} ${account.assetSymbol}…`)
    try {
      const funded = await submitFundSmartAccount(
        wallet,
        { smartAccountId: account.contractId, assetContractId: account.asset, amountUnits },
        CATALOG,
        setStatus,
      )
      setOnChainBalance(funded.balanceAfter ?? ((onChainBalance ?? 0n) + amountUnits))
      window.dispatchEvent(new Event('stemproof-budget-changed'))
      setStatus(`Funded smart account (tx ${funded.txHash.slice(0, 8)}…). Ready for x402 payments.`)
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Funding failed.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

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
        CATALOG,
        setStatus,
      )
      setContractIdInput(deployed.contractId)
      const record: SmartAccountRecord = {
        contractId: deployed.contractId,
        ownerWallet: wallet.account,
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
      const syncKey = `${record.contractId}:${wallet.account}:`
      autoSyncKeyRef.current = syncKey
      let synced: SyncResult
      try {
        await db.smartAccounts.put(record)
        synced = await ensureSmartAccountSynced(wallet, record)
      } catch (err) {
        if (autoSyncKeyRef.current === syncKey) autoSyncKeyRef.current = ''
        throw err
      }
      if (!synced.ok && autoSyncKeyRef.current === syncKey) {
        autoSyncKeyRef.current = ''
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
      setStatus(
        synced.ok
          ? `Deployed and synced smart account ${deployed.contractId.slice(0, 8)}… at ledger ${deployed.ledger}.`
          : `Deployed smart account ${deployed.contractId.slice(0, 8)}… at ledger ${deployed.ledger}. Background sync pending (${synced.error ?? synced.status}).`,
      )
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
        const onChain = await readOnChainBudget(trimmedContract, assetContract, CATALOG)
        if (!onChain) {
          throw new Error('On-chain get_budget readback returned empty for this contract and asset.')
        }
        spentUnits = onChain.spent
      }

      const record: SmartAccountRecord = {
        contractId: trimmedContract,
        ...(wallet && { ownerWallet: wallet.account }),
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
      if (wallet && navigator.onLine) {
        const syncKey = `${record.contractId}:${wallet.account}:`
        autoSyncKeyRef.current = syncKey
        let synced: SyncResult
        try {
          await db.smartAccounts.put(record)
          setStatus('Syncing smart account metadata with workspace service…')
          synced = await ensureSmartAccountSynced(wallet, record)
        } catch (err) {
          if (autoSyncKeyRef.current === syncKey) autoSyncKeyRef.current = ''
          throw err
        }
        if (!synced.ok && autoSyncKeyRef.current === syncKey) {
          autoSyncKeyRef.current = ''
        }
        setStatus(
          synced.ok
            ? 'Campaign smart account enrolled and verified on-chain.'
            : `Saved locally. Backend sync returned ${synced.status}: ${synced.error ?? 'check service logs'}.`,
        )
      } else {
        await db.smartAccounts.put(record)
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
      const [budget, liveBalance] = await Promise.all([
        readOnChainBudget(account.contractId, account.asset, CATALOG),
        readOnChainBalance(account.contractId, account.asset, CATALOG).catch(() => null),
      ])
      if (liveBalance !== null) setOnChainBalance(liveBalance)
      if (!budget) throw Error('Could not confirm the current budget. Last saved figures are unchanged.')
      const nextDelegates = await Promise.all(
        account.delegates.map(async (d) => {
          const chainDel = await readOnChainDelegate(account.contractId, d.delegatePubkey, CATALOG).catch(() => null)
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
      await db.smartAccounts.update(account.contractId, current => {
        if (BigInt(current.spent) > budget.spent) return false
        current.spent = String(budget.spent)
        current.budgetCap = String(budget.cap)
        current.maxPerOrder = String(budget.maxPerOrder)
        current.budgetCheckedAt = Date.now()
        if (Date.parse(current.expiresAt) <= Date.now()) current.status = 'expired'
        current.delegates = current.delegates.map(d => {
          const refreshed = nextDelegates.find(item => item.id === d.id)
          return refreshed && !d.revokedAt && !d.revocationPending && BigInt(refreshed.spent) >= BigInt(d.spent) ? refreshed : d
        })
      })
      window.dispatchEvent(new Event('stemproof-budget-changed'))
      if (wallet) {
        const latest = await db.smartAccounts.get(account.contractId)
        const reconciled = latest && await reconcileSmartAccountWithBackend(wallet, latest, agentPay).catch(() => null)
        setStatus(reconciled ? 'On-chain state refreshed and synced with workspace service.' : 'On-chain state refreshed (backend sync pending).')
      } else {
        setStatus('On-chain state refreshed.')
      }
    } catch (err) {
      setError(!navigator.onLine ? 'Offline. Showing the last saved budget until Stellar reconnects.' :
        describeSmartAccountError(err instanceof Error ? err.message : 'On-chain readback failed.'))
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
    let generatedKeyHex: string | null = null
    try {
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

      let normalizedKey: string
      if (delegatePubkey.trim()) {
        setStatus('Step 1/2 · Authorizing delegate on-chain…')
        normalizedKey = normalizeDelegatePubkeyHex(delegatePubkey)
      } else {
        setStatus('Step 1/3 · Generating non-extractable browser agent key…')
        const generated = await generateDelegateKeypair()
        generatedKeyHex = generated.delegatePubkeyHex
        normalizedKey = generated.delegatePubkeyHex
        setLocalSignerKeys((prev) => new Set([...prev, generated.delegatePubkeyHex]))
      }

      let id: string = crypto.randomUUID()
      let onChainTxHash: string | null = null
      if (wallet && navigator.onLine && wallet.signContractTx) {
        const prefix = generatedKeyHex ? 'Step 2/3 · ' : 'Step 1/2 · '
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
            CATALOG,
            (msg) => setStatus(`${prefix}${msg}`),
          )
          onChainTxHash = submitted.txHash
        } catch (err) {
          setStatus(`On-chain add_delegate was not completed (${err instanceof Error ? err.message : 'cancelled'}). Saving draft locally.`)
        }
      }
      const draftDelegate: SmartAccountDelegateRecord = {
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
        active: Boolean(onChainTxHash),
        revokedAt: null,
        txHash: onChainTxHash,
        createdAt: new Date().toISOString(),
      }
      if (wallet && onChainTxHash) {
        setStatus(generatedKeyHex ? 'Step 3/3 · Syncing delegate with workspace service…' : 'Step 2/2 · Syncing delegate with workspace service…')
        const syncRes = await ensureDelegateSynced(wallet, account, draftDelegate, agentPay).catch(() => null)
        if (syncRes?.ok && syncRes.serverDelegateId) {
          id = syncRes.serverDelegateId
        } else if (syncRes && !syncRes.ok) {
          setStatus(`Saved locally. Backend sync pending (${syncRes.status}: ${syncRes.error ?? 'waiting for on-chain add_delegate'}).`)
        }
      }

      const nextDelegate: SmartAccountDelegateRecord = { ...draftDelegate, id }
      await db.smartAccounts.update(account.contractId, current => {
        current.delegates.unshift(nextDelegate)
      })
      if (delegateRole === 'supervisor_agent') {
        const accountLeft = available(account.budgetCap, account.spent)
        const session: AgentSessionRecord = {
          sessionId: id,
          networkId: account.networkId,
          smartAccount: account.contractId,
          delegateId: id,
          delegatePubkey: normalizedKey,
          maxPerOrder: maxUnits.toString(),
          remainingCap: String(capUnits < accountLeft ? capUnits : accountLeft),
          requiredRightsMask: rightsMask,
          expiresAt: expiresIso,
          active: Boolean(onChainTxHash),
          createdAt: new Date().toISOString(),
        }
        await db.agentSessions.put(session)
      }
      setDelegatePubkey('')
      setStatus(onChainTxHash ? 'Delegate created, authorized on-chain, and ready to sign.' : 'Draft saved. Authorize this key on-chain and refresh before use.')
    } catch (err) {
      if (generatedKeyHex) {
        await deleteDelegateKey(generatedKeyHex).catch(() => {})
        setLocalSignerKeys((prev) => {
          const next = new Set(prev)
          next.delete(generatedKeyHex!)
          return next
        })
      }
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Could not add delegate.'))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  async function handleAuthorizeDraftDelegate(delegate: SmartAccountDelegateRecord) {
    if (!account) return
    if (!wallet || !navigator.onLine || !wallet.signContractTx) {
      setError('Connect a signing Testnet wallet online to authorize this draft delegate.')
      return
    }
    const expiresMs = Date.parse(delegate.expiresAt)
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      setError('This draft delegate has expired. Revoke it and create a new delegate.')
      return
    }
    setBusy(true)
    setError('')
    setStatus('Checking on-chain delegate status…')
    try {
      const existingOnChain = await readOnChainDelegate(account.contractId, delegate.delegatePubkey, CATALOG).catch(() => null)
      let onChainTxHash: string | null = delegate.txHash ?? null
      if (!existingOnChain?.active) {
        const submitted = await submitAddDelegate(
          wallet,
          {
            smartAccountId: account.contractId,
            credentialId: account.credentialId,
            delegatePubkey: delegate.delegatePubkey,
            role: delegate.role,
            maxPerOrder: BigInt(delegate.maxPerOrder),
            budgetCap: BigInt(delegate.budgetCap),
            expiresAtSec: BigInt(Math.floor(expiresMs / 1000)),
            requiredRightsMask: delegate.requiredRightsMask,
            humanApprovalRequiredForPrivate: delegate.humanApprovalRequiredForPrivate,
          },
          CATALOG,
          setStatus,
        )
        onChainTxHash = submitted.txHash
      }
      let nextId = delegate.id
      const activeDelegate: SmartAccountDelegateRecord = {
        ...delegate,
        active: true,
        revokedAt: null,
        revocationPending: false,
        txHash: onChainTxHash,
        nonce: existingOnChain ? Number(existingOnChain.nonce) : delegate.nonce,
        spent: existingOnChain ? existingOnChain.spent.toString() : delegate.spent,
      }
      setStatus('Syncing authorized delegate with workspace service…')
      const syncRes = await ensureDelegateSynced(wallet, account, activeDelegate, agentPay).catch(() => null)
      if (syncRes?.ok && syncRes.serverDelegateId) nextId = syncRes.serverDelegateId
      const finalDelegate: SmartAccountDelegateRecord = { ...activeDelegate, id: nextId }
      await db.transaction('rw', db.smartAccounts, db.agentSessions, async () => {
        await db.smartAccounts.update(account.contractId, (current) => {
          current.delegates = current.delegates.map((item) =>
            item.id === delegate.id || item.delegatePubkey === delegate.delegatePubkey ? finalDelegate : item,
          )
        })
        if (delegate.role === 'supervisor_agent') {
          const accountLeft = available(account.budgetCap, account.spent)
          const capUnits = BigInt(delegate.budgetCap)
          if (nextId !== delegate.id) await db.agentSessions.delete(delegate.id).catch(() => {})
          await db.agentSessions.put({
            sessionId: nextId,
            networkId: account.networkId,
            smartAccount: account.contractId,
            delegateId: nextId,
            delegatePubkey: delegate.delegatePubkey,
            maxPerOrder: delegate.maxPerOrder,
            remainingCap: String(capUnits < accountLeft ? capUnits : accountLeft),
            requiredRightsMask: delegate.requiredRightsMask,
            expiresAt: delegate.expiresAt,
            active: true,
            createdAt: delegate.createdAt,
          })
        }
      })
      window.dispatchEvent(new Event('stemproof-budget-changed'))
      setStatus(
        syncRes && !syncRes.ok
          ? `Delegate authorized on-chain. Backend sync pending (${syncRes.status}: ${syncRes.error ?? 'retry refresh'}).`
          : 'Delegate authorized on-chain and ready to sign.',
      )
    } catch (err) {
      setError(describeSmartAccountError(err instanceof Error ? err.message : 'Could not authorize delegate on-chain.'))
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
      await db.transaction('rw', db.smartAccounts, db.agentSessions, async () => {
        await db.smartAccounts.update(account.contractId, current => {
          for (const d of current.delegates) {
            if (d.delegatePubkey === delegate.delegatePubkey && !d.revokedAt)
              Object.assign(d, { active: false, revocationPending: true })
          }
        })
        await db.agentSessions.where('smartAccount').equals(account.contractId)
          .filter(s => s.delegatePubkey === delegate.delegatePubkey).modify({ active: false })
      })
      setRevokeConfirmId(null)
      window.dispatchEvent(new Event('stemproof-budget-changed'))
      if (!wallet?.signContractTx || !navigator.onLine)
        throw Error('Paused on this device. Connect the funding wallet online to confirm revocation on Stellar.')
      const check = () => readOnChainDelegate(account.contractId, delegate.delegatePubkey, CATALOG)
      if ((await check())?.active !== false) {
        await submitRevokeDelegate(wallet, {
          smartAccountId: account.contractId,
          credentialId: account.credentialId,
          delegatePubkey: delegate.delegatePubkey,
        }, CATALOG, setStatus)
        if ((await check())?.active !== false)
          throw Error('Paused locally. Stellar has not confirmed revocation. Retry to check again.')
      }
      const revokedAt = new Date().toISOString()
      await db.smartAccounts.update(account.contractId, current => {
        for (const d of current.delegates) {
          if (d.delegatePubkey === delegate.delegatePubkey)
            Object.assign(d, { active: false, revokedAt, revocationPending: false })
        }
      })
      await deleteDelegateKey(delegate.delegatePubkey).catch(() => {})
      setLocalSignerKeys(prev => {
        const next = new Set(prev)
        next.delete(delegate.delegatePubkey.toLowerCase())
        return next
      })
      try {
        const payloadDigest = await sha256Hex(`${account.contractId}:${delegate.id}:revoke`)
        const auth = await authorize(wallet, 'revoke_delegate', delegate.id, {
          api: '/api/v4/',
          deployment: CATALOG,
          payloadDigest,
        })
        const res = await fetch(
          `/api/v4/smart-accounts/${encodeURIComponent(account.contractId)}/delegates/${encodeURIComponent(delegate.id)}/revoke`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: enc({ ownerWallet: wallet.account, nonceId: auth.nonceId, authSignature: auth.signature }),
          },
        )
        if (!res.ok) throw Error('Sync pending')
        setStatus('Revocation confirmed on Stellar.')
      } catch {
        setStatus('Revocation confirmed on Stellar. Workspace sync pending.')
      }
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
          <SmartAccountSetup
            busy={busy}
            hasWallet={Boolean(wallet)}
            passkey={passkey}
            campaignIdHex={campaignIdHex}
            assetSymbol={assetSymbol}
            assetContract={assetContract}
            capInput={capInput}
            maxOrderInput={maxOrderInput}
            expiryInput={expiryInput}
            allowedContract={allowedContract}
            contractIdInput={contractIdInput}
            onAssetSymbolChange={setAssetSymbol}
            onCapInputChange={setCapInput}
            onMaxOrderInputChange={setMaxOrderInput}
            onExpiryInputChange={setExpiryInput}
            onAllowedContractChange={setAllowedContract}
            onContractIdInputChange={setContractIdInput}
            onCreatePasskey={() => void handleCreatePasskey()}
            onDeployOnChain={() => void handleDeployOnChain()}
            onEnrollAccount={(e) => void handleEnrollAccount(e)}
          />
        ) : (
          <>
            <div className="sa-summary">
              <div className="sa-summary-head">
                <div className="sa-row">
                  <StatusBadge tone={isOver ? 'fail' : Date.parse(account.expiresAt) <= Date.now() ? 'warn' : 'pass'}>
                    {isOver ? 'Cap exceeded' : Date.parse(account.expiresAt) <= Date.now() ? 'Expired' : 'Active'}
                  </StatusBadge>
                  <span className="sa-pill sp-mono">{account.assetSymbol}</span>
                  {onChainBalance !== null && (
                    <StatusBadge tone={onChainBalance === 0n ? 'warn' : 'neutral'}>
                      Balance: {formatAssetAmount(onChainBalance.toString(), account.assetSymbol)} {account.assetSymbol}
                    </StatusBadge>
                  )}
                  {v4SaAllowed === false && <StatusBadge tone="warn">Older checkout policy</StatusBadge>}
                </div>
                <div className="sa-row">
                  {wallet && onChainBalance !== null && onChainBalance < (capBig > spentBig ? capBig - spentBig : 0n) && (
                    <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-sm"
                      disabled={busy}
                      onClick={() => {
                        const target = capBig > spentBig ? capBig - spentBig : 0n
                        const needed = target > onChainBalance ? target - onChainBalance : 0n
                        void handleFundSmartAccount(needed)
                      }}
                    >
                      Fund {formatAssetAmount(((capBig > spentBig ? capBig - spentBig : 0n) - onChainBalance).toString(), account.assetSymbol)} {account.assetSymbol}
                    </button>
                  )}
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
                        Budget pinned
                      </>
                    ) : (
                      'Pin budget'
                    )}
                  </button>
                </div>
              </div>
              <p className="sp-field-hint">Pin this budget to the wallet bar. Studio purchases use your wallet. Delegated Supervisor purchases use the campaign account.</p>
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

            {unpaidCheckouts.length > 0 && (
              <section className="sa-section" aria-label="Unpaid checkouts">
                <div className="sa-summary-head">
                  <h4>Unpaid checkouts</h4>
                  <StatusBadge tone="warn">{unpaidCheckouts.length} open</StatusBadge>
                </div>
                <p className="sp-field-hint">
                  No payment was recorded for these checkouts. Cancel one to unlock its recordings immediately.
                </p>
                <ul className="sa-delegates">
                  {unpaidCheckouts.map((checkout) => (
                    <li className="sa-delegate-row" key={checkout.procurementId}>
                      <div className="sa-delegate-head">
                        <div className="sa-row">
                          <strong>{displayStemName(checkout.stemId, checkout.procurementId)}</strong>
                          <StatusBadge tone="warn">
                            {hasLocalPendingTx ? 'Recovery pending' : 'Unpaid checkout'}
                          </StatusBadge>
                        </div>
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          disabled={busy || hasLocalPendingTx}
                          onClick={() => void handleCancelCheckout(checkout)}
                        >
                          Cancel checkout
                        </button>
                      </div>
                      <div className="sa-delegate-meta">
                        <span>Checkout {checkout.procurementId.slice(0, 8)}…</span>
                        {checkout.amountUnits && (
                          <span>
                            {formatAssetAmount(checkout.amountUnits, checkout.assetSymbol ?? account.assetSymbol)}{' '}
                            {checkout.assetSymbol ?? account.assetSymbol}
                          </span>
                        )}
                        {checkout.expiresAt && <span>{formatCheckoutExpiry(checkout.expiresAt)}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <SmartAccountDelegates
              account={account}
              busy={busy}
              hasWallet={Boolean(wallet)}
              localSignerKeys={localSignerKeys}
              delegatePubkey={delegatePubkey}
              delegateRole={delegateRole}
              delCapInput={delCapInput}
              delMaxInput={delMaxInput}
              delExpiryInput={delExpiryInput}
              rightsMask={rightsMask}
              requireHumanForPrivate={requireHumanForPrivate}
              revokeConfirmId={revokeConfirmId}
              onDelegatePubkeyChange={setDelegatePubkey}
              onDelegateRoleChange={setDelegateRole}
              onDelCapInputChange={setDelCapInput}
              onDelMaxInputChange={setDelMaxInput}
              onDelExpiryInputChange={setDelExpiryInput}
              onToggleRightBit={(bit, checked) => setRightsMask((prev) => (checked ? prev | bit : prev & ~bit))}
              onRequireHumanForPrivateChange={setRequireHumanForPrivate}
              onRevokeConfirmIdChange={setRevokeConfirmId}
              onAddDelegate={(e) => void handleAddDelegate(e)}
              onAuthorizeDraftDelegate={(d) => void handleAuthorizeDraftDelegate(d)}
              onRevokeDelegate={(d) => void handleRevokeDelegate(d)}
            />
          </>
        )}
      </div>
    </ActionDialog>
  )
}
