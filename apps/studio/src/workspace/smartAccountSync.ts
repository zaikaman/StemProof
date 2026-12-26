import type { PayoutWallet } from '@stemproof/stellar'
import { ARRANGEMENT_V4_PQ } from '../../../../packages/stellar/src/deployment'
import type {
  AgentSessionRecord,
  SmartAccountDelegateRecord,
  SmartAccountRecord,
} from '../../../../packages/stellar/src/smartAccountWallet'
import { authorize, enc } from '../catalog/api'
import { db } from '../orders/db'

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export interface SyncResult {
  ok: boolean
  status: number
  error?: string
  serverDelegateId?: string
}

export async function ensureSmartAccountSynced(
  wallet: PayoutWallet,
  record: SmartAccountRecord,
): Promise<SyncResult> {
  if (typeof wallet.signApproval !== 'function') {
    return { ok: false, status: 0, error: 'Wallet cannot sign sync challenges.' }
  }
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
  if (res.ok) return { ok: true, status: res.status }
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  if (res.status === 409 && body?.error && /already registered/i.test(body.error)) {
    return { ok: true, status: res.status }
  }
  return { ok: false, status: res.status, ...(body?.error ? { error: body.error } : {}) }
}

async function fetchServerAccount(contractId: string): Promise<{
  contractId: string
  delegates: Array<{ id: string; delegatePubkey: string; revokedAt: string | null; active: boolean }>
} | null> {
  const res = await fetch(`/api/v4/smart-accounts/${encodeURIComponent(contractId)}`, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  })
  if (!res.ok) return null
  return (await res.json()) as {
    contractId: string
    delegates: Array<{ id: string; delegatePubkey: string; revokedAt: string | null; active: boolean }>
  }
}

export async function ensureDelegateSynced(
  wallet: PayoutWallet,
  account: SmartAccountRecord,
  delegate: SmartAccountDelegateRecord,
): Promise<SyncResult> {
  if (typeof wallet.signApproval !== 'function') {
    return { ok: false, status: 0, error: 'Wallet cannot sign sync challenges.' }
  }
  const existing = await fetchServerAccount(account.contractId)
  if (!existing) {
    const syncedAccount = await ensureSmartAccountSynced(wallet, account)
    if (!syncedAccount.ok) return syncedAccount
  } else {
    const matched = existing.delegates.find(
      (d) => d.delegatePubkey.toLowerCase() === delegate.delegatePubkey.toLowerCase() && !d.revokedAt,
    )
    if (matched) {
      return { ok: true, status: 200, serverDelegateId: matched.id }
    }
  }

  const payloadDigest = await sha256Hex(
    `${account.contractId}:${delegate.delegatePubkey}:${delegate.role}:${delegate.budgetCap}:${delegate.maxPerOrder}:${delegate.requiredRightsMask}:${delegate.expiresAt}`,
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
      delegatePubkey: delegate.delegatePubkey,
      role: delegate.role,
      maxPerOrder: delegate.maxPerOrder,
      budgetCap: delegate.budgetCap,
      requiredRightsMask: delegate.requiredRightsMask,
      humanApprovalRequiredForPrivate: delegate.humanApprovalRequiredForPrivate,
      expiresAt: delegate.expiresAt,
      nonceId: auth.nonceId,
      authSignature: auth.signature,
    }),
  })
  if (res.ok) {
    const body = (await res.json()) as { id: string }
    return { ok: true, status: res.status, serverDelegateId: body.id }
  }
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  return { ok: false, status: res.status, ...(body?.error ? { error: body.error } : {}) }
}

/**
 * Automatically reconciles a local smart account and all active delegates with
 * the workspace backend, rewriting local delegate/session UUIDs if the server
 * already holds a canonical record for the same delegate pubkey.
 */
export async function reconcileSmartAccountWithBackend(
  wallet: PayoutWallet,
  account: SmartAccountRecord,
): Promise<{ account: SmartAccountRecord; sessionUpdated: boolean }> {
  const existingServer = await fetchServerAccount(account.contractId).catch(() => null)
  if (!existingServer) {
    const acctRes = await ensureSmartAccountSynced(wallet, account)
    if (!acctRes.ok) return { account, sessionUpdated: false }
  }

  let sessionUpdated = false
  const nextDelegates: SmartAccountDelegateRecord[] = []
  for (const d of account.delegates) {
    if (d.revokedAt || !d.active) {
      nextDelegates.push(d)
      continue
    }
    const serverMatch = existingServer?.delegates.find(
      (sd) => sd.delegatePubkey.toLowerCase() === d.delegatePubkey.toLowerCase() && !sd.revokedAt,
    )
    const canonicalId = serverMatch
      ? serverMatch.id
      : (await ensureDelegateSynced(wallet, account, d).catch(() => null))?.serverDelegateId

    if (canonicalId && canonicalId !== d.id) {
      nextDelegates.push({ ...d, id: canonicalId })
      const oldSession = await db.agentSessions.get(d.id).catch(() => undefined)
      if (oldSession) {
        const nextSession: AgentSessionRecord = {
          ...oldSession,
          sessionId: canonicalId,
          delegateId: canonicalId,
        }
        await db.agentSessions.delete(d.id).catch(() => {})
        await db.agentSessions.put(nextSession)
        sessionUpdated = true
      }
    } else {
      nextDelegates.push(d)
    }
  }
  const nextAccount = { ...account, delegates: nextDelegates }
  if (sessionUpdated || JSON.stringify(nextDelegates) !== JSON.stringify(account.delegates)) {
    await db.smartAccounts.update(account.contractId, { delegates: nextDelegates })
  }
  return { account: nextAccount, sessionUpdated }
}

async function persistCanonicalDelegateId(
  session: AgentSessionRecord,
  canonicalId: string,
): Promise<AgentSessionRecord> {
  const next: AgentSessionRecord = {
    ...session,
    sessionId: canonicalId,
    delegateId: canonicalId,
  }
  if (canonicalId !== session.sessionId) {
    await db.agentSessions.delete(session.sessionId).catch(() => {})
  }
  await db.agentSessions.put(next)

  const localAcct = await db.smartAccounts.get(session.smartAccount).catch(() => undefined)
  if (localAcct) {
    let changed = false
    const nextDelegates = localAcct.delegates.map((d) => {
      if (
        d.id === session.delegateId ||
        d.delegatePubkey.toLowerCase() === session.delegatePubkey.toLowerCase()
      ) {
        if (d.id !== canonicalId) {
          changed = true
          return { ...d, id: canonicalId }
        }
      }
      return d
    })
    if (changed) {
      await db.smartAccounts.update(localAcct.contractId, { delegates: nextDelegates }).catch(() => {})
    }
  }
  return next
}

/**
 * Automatically looks up and reconciles a single AgentSessionRecord against
 * the workspace backend (called by Supervisor when /budget returns 404).
 */
export async function autoSyncAgentSession(
  wallet: PayoutWallet,
  session: AgentSessionRecord,
): Promise<AgentSessionRecord | null> {
  // Fast path: check if server already has this delegate pubkey under a canonical UUID.
  const serverAcct = await fetchServerAccount(session.smartAccount).catch(() => null)
  const serverMatch = serverAcct?.delegates.find(
    (d) => d.delegatePubkey.toLowerCase() === session.delegatePubkey.toLowerCase() && !d.revokedAt,
  )
  if (serverMatch) {
    return persistCanonicalDelegateId(session, serverMatch.id)
  }

  const localAcct = await db.smartAccounts.get(session.smartAccount).catch(() => undefined)
  if (!localAcct) return null
  const localDel =
    localAcct.delegates.find((d) => d.id === session.delegateId) ??
    localAcct.delegates.find((d) => d.delegatePubkey.toLowerCase() === session.delegatePubkey.toLowerCase())
  if (!localDel) return null

  const delRes = await ensureDelegateSynced(wallet, localAcct, localDel).catch(() => null)
  if (!delRes?.ok || !delRes.serverDelegateId) return null
  return persistCanonicalDelegateId(session, delRes.serverDelegateId)
}
