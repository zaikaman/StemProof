import type { PayoutWallet } from '@stemproof/stellar'
import { CATALOG } from '../../../../packages/stellar/src/deployment'
import type {
  AgentSessionRecord,
  SmartAccountDelegateRecord,
  SmartAccountRecord,
} from '../../../../packages/stellar/src/smartAccountWallet'
import { authorize, enc } from '../catalog/api'
import { db } from '../orders/db'
import type { AgentFetch } from '../supervisor/agentClient'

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

interface InFlightAccountSync {
  payloadKey: string
  promise: Promise<SyncResult>
}

const inFlightAccountSyncs = new Map<string, InFlightAccountSync>()

function accountSyncKey(networkId: string, contractId: string, walletAccount: string): string {
  return `${networkId}:${contractId}:${walletAccount}`
}

function accountPayloadKey(record: SmartAccountRecord): string {
  return `${record.campaignId}:${record.credentialId}:${record.rootPubkeyHex}:${record.asset}:${record.budgetCap}:${record.maxPerOrder}:${record.expiresAt}`
}

async function waitForInFlightAccountSync(
  networkId: string,
  contractId: string,
  walletAccount: string,
): Promise<{ result: SyncResult | null } | null> {
  const existing = inFlightAccountSyncs.get(accountSyncKey(networkId, contractId, walletAccount))
  if (!existing) return null
  const result = await existing.promise.catch(() => null)
  return { result }
}

async function syncSmartAccountOnce(
  wallet: PayoutWallet,
  record: SmartAccountRecord,
): Promise<SyncResult> {
  const syncCampaignId = /^[a-f0-9]{64}$/.test(record.campaignId)
    ? record.campaignId
    : await sha256Hex(record.campaignId)
  const payloadDigest = await sha256Hex(
    `${record.contractId}:${syncCampaignId}:${record.rootPubkeyHex}:${record.asset}:${record.budgetCap}:${record.maxPerOrder}:${record.expiresAt}`,
  )
  const auth = await authorize(wallet, 'register_smart_account', record.contractId, {
    api: '/api/v4/',
    deployment: CATALOG,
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
  return { ok: false, status: res.status, ...(body?.error ? { error: body.error } : {}) }
}

export async function ensureSmartAccountSynced(
  wallet: PayoutWallet,
  record: SmartAccountRecord,
): Promise<SyncResult> {
  if (typeof wallet.signApproval !== 'function') {
    return { ok: false, status: 0, error: 'Wallet cannot sign sync challenges.' }
  }
  const key = accountSyncKey(record.networkId, record.contractId, wallet.account)
  const payloadKey = accountPayloadKey(record)
  const existing = inFlightAccountSyncs.get(key)
  if (existing) {
    if (existing.payloadKey === payloadKey) return existing.promise
    await existing.promise.catch(() => null)
    return ensureSmartAccountSynced(wallet, record)
  }
  const promise = syncSmartAccountOnce(wallet, record).finally(() => {
    if (inFlightAccountSyncs.get(key)?.promise === promise) {
      inFlightAccountSyncs.delete(key)
    }
  })
  inFlightAccountSyncs.set(key, { payloadKey, promise })
  return promise
}

type ServerAccountFetchResult =
  | {
      status: 'ok'
      account: {
        contractId: string
        delegates: Array<{ id: string; delegatePubkey: string; revokedAt: string | null; active: boolean }>
      }
    }
  | { status: 'not_found' }
  | { status: 'error'; httpStatus: number }

function toBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

async function fetchServerAccount(
  contractId: string,
  wallet: PayoutWallet,
  agentFetch?: AgentFetch,
): Promise<ServerAccountFetchResult> {
  const url = `/api/v4/smart-accounts/${encodeURIComponent(contractId)}`
  let res: Response
  if (agentFetch) {
    res = await agentFetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    })
  } else {
    const auth = await authorize(wallet, 'agent_read', contractId, {
      api: '/api/v4/',
      deployment: CATALOG,
    })
    const proof = toBase64(
      JSON.stringify({
        wallet: wallet.account,
        nonceId: auth.nonceId,
        signature: auth.signature,
        resourceId: contractId,
      }),
    )
    res = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: { 'X-StemProof-Auth': proof },
    })
  }
  if (res.status === 404) return { status: 'not_found' }
  if (!res.ok) return { status: 'error', httpStatus: res.status }
  return {
    status: 'ok',
    account: (await res.json()) as {
      contractId: string
      delegates: Array<{ id: string; delegatePubkey: string; revokedAt: string | null; active: boolean }>
    },
  }
}

export async function ensureDelegateSynced(
  wallet: PayoutWallet,
  account: SmartAccountRecord,
  delegate: SmartAccountDelegateRecord,
  agentFetch?: AgentFetch,
): Promise<SyncResult> {
  if (typeof wallet.signApproval !== 'function') {
    return { ok: false, status: 0, error: 'Wallet cannot sign sync challenges.' }
  }
  const inFlight = await waitForInFlightAccountSync(account.networkId, account.contractId, wallet.account)
  if (inFlight && !inFlight.result?.ok) {
    return inFlight.result ?? { ok: false, status: 0, error: 'Smart account sync failed.' }
  }
  const existing = await fetchServerAccount(account.contractId, wallet, agentFetch)
  if (existing.status === 'error') {
    return { ok: false, status: existing.httpStatus }
  }
  if (existing.status === 'not_found') {
    const syncedAccount = await ensureSmartAccountSynced(wallet, account)
    if (!syncedAccount.ok) return syncedAccount
  } else {
    const matched = existing.account.delegates.find(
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
    deployment: CATALOG,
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
  agentFetch?: AgentFetch,
): Promise<{ account: SmartAccountRecord; sessionUpdated: boolean }> {
  const activeLocalDelegates = account.delegates.filter((d) => !d.revokedAt && d.active)
  const inFlight = await waitForInFlightAccountSync(account.networkId, account.contractId, wallet.account)
  if (inFlight) {
    if (!inFlight.result?.ok || activeLocalDelegates.length === 0) {
      return { account, sessionUpdated: false }
    }
  }
  const fetched = await fetchServerAccount(account.contractId, wallet, agentFetch).catch(() => null)
  if (!fetched || fetched.status === 'error') {
    return { account, sessionUpdated: false }
  }
  const existingServer = fetched.status === 'ok' ? fetched.account : null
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
      : (await ensureDelegateSynced(wallet, account, d, agentFetch).catch(() => null))?.serverDelegateId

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
  agentFetch?: AgentFetch,
): Promise<AgentSessionRecord | null> {
  const inFlight = await waitForInFlightAccountSync(session.networkId, session.smartAccount, wallet.account)
  if (inFlight && !inFlight.result?.ok) {
    return null
  }
  // Fast path: check if server already has this delegate pubkey under a canonical UUID.
  const fetched = await fetchServerAccount(session.smartAccount, wallet, agentFetch).catch(() => null)
  if (fetched?.status === 'error' && (fetched.httpStatus === 401 || fetched.httpStatus === 403)) {
    return null
  }
  const serverAcct = fetched?.status === 'ok' ? fetched.account : null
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

  const delRes = await ensureDelegateSynced(wallet, localAcct, localDel, agentFetch).catch(() => null)
  if (!delRes?.ok || !delRes.serverDelegateId) return null
  return persistCanonicalDelegateId(session, delRes.serverDelegateId)
}
