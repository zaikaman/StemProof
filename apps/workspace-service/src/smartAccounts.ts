import { createHash, randomUUID } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { authenticateCaller } from './agentPay.ts'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import { bearerDigest } from './studioSync.ts'

const hex64 = z.string().regex(/^[a-f0-9]{64}$/)
const isoUtc = z.string().refine((v) => Number.isFinite(Date.parse(v)), 'Invalid ISO UTC timestamp')
const uintStr = z.string().regex(/^\d+$/).refine((v) => {
  try {
    return BigInt(v) >= 0n
  } catch {
    return false
  }
}, 'Invalid integer amount')

const posIntStr = uintStr.refine((v) => BigInt(v) > 0n, 'Amount must be positive')

const createAccountSchema = z.strictObject({
  contractId: z.string().refine((v) => StrKey.isValidContract(v), 'Invalid contract ID'),
  ownerWallet: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v), 'Invalid owner wallet'),
  campaignId: hex64,
  ownerPasskeyId: z.string().min(1).max(512),
  rootPubkeyHex: z.string().regex(/^04[a-f0-9]{128}$/, 'Root pubkey must be 65-byte uncompressed SEC1 hex'),
  asset: z.string().refine((v) => StrKey.isValidContract(v), 'Invalid asset SAC ID'),
  budgetCap: posIntStr,
  maxPerOrder: posIntStr,
  expiresAt: isoUtc,
  nonceId: z.uuid(),
  authSignature: z.string().regex(/^[a-f0-9]{128}$/),
})

const addDelegateSchema = z.strictObject({
  id: z.uuid().optional(),
  ownerWallet: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v)),
  delegatePubkey: z.string().regex(/^[a-f0-9]{64}$/, 'Delegate pubkey must be 64-char hex'),
  role: z.enum(['editor', 'supervisor_agent']),
  maxPerOrder: posIntStr,
  budgetCap: posIntStr,
  requiredRightsMask: z.number().int().min(0).max(0xffff),
  humanApprovalRequiredForPrivate: z.boolean().default(true),
  expiresAt: isoUtc,
  txHash: hex64.optional(),
  nonceId: z.uuid(),
  authSignature: z.string().regex(/^[a-f0-9]{128}$/),
})

const revokeDelegateSchema = z.strictObject({
  ownerWallet: z.string().refine((v) => StrKey.isValidEd25519PublicKey(v)),
  txHash: hex64.optional(),
  nonceId: z.uuid(),
  authSignature: z.string().regex(/^[a-f0-9]{128}$/),
})

export interface ExpectedSmartAccountState {
  asset: string
  budgetCap: string
  maxPerOrder: string
  rootPubkeyHex: string
  expiresAt: string
  campaignId: string
  ownerPasskeyId: string
}

export interface SmartAccountRouteOptions {
  scope: ChallengeScope
  verifyOnChainAccount?: (contractId: string, expected: ExpectedSmartAccountState) => Promise<boolean>
  verifyOnChainDelegate?: (contractId: string, delegatePubkey: string, expectedActive: boolean) => Promise<boolean>
}

interface SmartAccountRow {
  contract_id: string
  network_id: string
  owner_wallet: string | null
  campaign_id: string
  owner_passkey_id: string
  root_pubkey_hex: string
  asset: string
  budget_cap: string
  max_per_order: string
  expires_at: Date | string
  status: 'active' | 'expired' | 'revoked'
  created_at: Date | string
}

interface DelegateRow {
  id: string
  smart_account: string
  delegate_pubkey: string
  role: 'editor' | 'supervisor_agent'
  max_per_order: string
  budget_cap: string
  required_rights_mask: number
  human_approval_required_for_private: boolean
  expires_at: Date | string
  revoked_at: Date | string | null
  paused_at: Date | string | null
  created_at: Date | string
}

function toIso(v: Date | string | null): string | null {
  if (v === null) return null
  if (v instanceof Date) return v.toISOString()
  const ms = Date.parse(v)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : v
}

function parseDelegatesJson(raw: unknown): DelegateRow[] {
  if (Array.isArray(raw)) return raw as DelegateRow[]
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as DelegateRow[]) : []
    } catch {
      return []
    }
  }
  return []
}

function mapDelegate(r: DelegateRow) {
  const revokedAt = toIso(r.revoked_at)
  const pausedAt = toIso(r.paused_at ?? null)
  const expiresAt = toIso(r.expires_at)!
  const active = revokedAt === null && pausedAt === null && Date.parse(expiresAt) > Date.now()
  return {
    id: r.id,
    smartAccount: r.smart_account,
    delegatePubkey: r.delegate_pubkey,
    role: r.role,
    maxPerOrder: r.max_per_order,
    budgetCap: r.budget_cap,
    requiredRightsMask: r.required_rights_mask,
    humanApprovalRequiredForPrivate: r.human_approval_required_for_private,
    expiresAt,
    revokedAt,
    pausedAt,
    active,
    createdAt: toIso(r.created_at)!,
  }
}

function mapAccount(r: SmartAccountRow, delegates: DelegateRow[]) {
  const expiresAt = toIso(r.expires_at)!
  const derivedStatus = r.status === 'active' && Date.parse(expiresAt) <= Date.now() ? 'expired' : r.status
  return {
    contractId: r.contract_id,
    networkId: r.network_id,
    ownerWallet: r.owner_wallet ?? null,
    campaignId: r.campaign_id,
    ownerPasskeyId: r.owner_passkey_id,
    rootPubkeyHex: r.root_pubkey_hex,
    asset: r.asset,
    budgetCap: r.budget_cap,
    maxPerOrder: r.max_per_order,
    expiresAt,
    status: derivedStatus,
    delegates: delegates.map(mapDelegate),
    createdAt: toIso(r.created_at)!,
  }
}

function isSmartAccountOwner(ownerWallet: string | null, callerWallet: string): boolean {
  return typeof ownerWallet === 'string' && ownerWallet.length > 0 && ownerWallet === callerWallet
}

function matchesRegistration(
  existing: SmartAccountRow,
  networkId: string,
  data: z.infer<typeof createAccountSchema>,
): boolean {
  return (
    existing.network_id === networkId &&
    isSmartAccountOwner(existing.owner_wallet, data.ownerWallet) &&
    existing.campaign_id === data.campaignId &&
    existing.owner_passkey_id === data.ownerPasskeyId &&
    existing.root_pubkey_hex === data.rootPubkeyHex &&
    existing.asset === data.asset &&
    BigInt(existing.budget_cap) === BigInt(data.budgetCap) &&
    BigInt(existing.max_per_order) === BigInt(data.maxPerOrder) &&
    Date.parse(toIso(existing.expires_at)!) === Date.parse(data.expiresAt)
  )
}

export function smartAccountRoutes(sql: postgres.Sql, options: SmartAccountRouteOptions): Hono {
  const app = new Hono()
  const { scope } = options

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })

  app.get('/', async (c) => {
    const campaignId = c.req.query('campaignId')
    if (campaignId !== undefined && !/^[a-f0-9]{64}$/.test(campaignId)) {
      return c.json({ error: 'Invalid campaignId filter' }, 400)
    }
    const bearer = c.req.header('Authorization')
    if (bearer) {
      const digest = bearerDigest(bearer)
      if (!digest) {
        return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
      }
      const rows = await sql<(Partial<SmartAccountRow> & { session_wallet: string | null; delegates: unknown })[]>`
        with session as (
          select wallet from studio_sessions
          where digest = ${digest} and expires_at > now()
        )
        select
          (select wallet from session) as session_wallet,
          sa.contract_id, sa.network_id, sa.owner_wallet, sa.campaign_id, sa.owner_passkey_id, sa.root_pubkey_hex,
          sa.asset, sa.budget_cap, sa.max_per_order, sa.expires_at, sa.status, sa.created_at,
          case
            when sa.contract_id is not null then coalesce((
              select json_agg(d order by d.created_at desc)
              from (
                select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
                       required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at, created_at
                from smart_account_delegates
                where smart_account = sa.contract_id
              ) d
            ), '[]'::json)
            else '[]'::json
          end as delegates
        from (select 1) as _anchor
        left join session s on true
        left join campaign_smart_accounts sa
          on sa.network_id = ${scope.networkId}
         and sa.owner_wallet = s.wallet
         and (${campaignId ?? null}::text is null or sa.campaign_id = ${campaignId ?? null}::text)
        order by sa.created_at desc
      `
      if (!rows[0]?.session_wallet) {
        return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
      }
      const accounts = rows
        .filter((r): r is SmartAccountRow & { session_wallet: string; delegates: unknown } => Boolean(r.contract_id))
        .map((r) => mapAccount(r, parseDelegatesJson(r.delegates)))
      return c.json({
        networkId: scope.networkId,
        accounts,
      })
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', {
      resourceId: campaignId ?? 'smart-accounts',
    })
    if (!caller) {
      return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    }
    const rows = await sql<(SmartAccountRow & { delegates: unknown })[]>`
      select sa.contract_id, sa.network_id, sa.owner_wallet, sa.campaign_id, sa.owner_passkey_id, sa.root_pubkey_hex,
             sa.asset, sa.budget_cap, sa.max_per_order, sa.expires_at, sa.status, sa.created_at,
             coalesce((
               select json_agg(d order by d.created_at desc)
               from (
                 select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
                        required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at, created_at
                 from smart_account_delegates
                 where smart_account = sa.contract_id
               ) d
             ), '[]'::json) as delegates
      from campaign_smart_accounts sa
      where sa.network_id = ${scope.networkId}
        and sa.owner_wallet = ${caller}
        and (${campaignId ?? null}::text is null or sa.campaign_id = ${campaignId ?? null}::text)
      order by sa.created_at desc
    `
    return c.json({
      networkId: scope.networkId,
      accounts: rows.map((a) => mapAccount(a, parseDelegatesJson(a.delegates))),
    })
  })

  app.get('/:contractId', async (c) => {
    const contractId = c.req.param('contractId')
    if (!StrKey.isValidContract(contractId)) {
      return c.json({ error: 'Invalid smart account contract ID' }, 400)
    }
    const bearer = c.req.header('Authorization')
    if (bearer) {
      const digest = bearerDigest(bearer)
      if (!digest) {
        return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
      }
      const rows = await sql<(Partial<SmartAccountRow> & { session_wallet: string | null; delegates: unknown })[]>`
        with session as (
          select wallet from studio_sessions
          where digest = ${digest} and expires_at > now()
        )
        select
          (select wallet from session) as session_wallet,
          sa.contract_id, sa.network_id, sa.owner_wallet, sa.campaign_id, sa.owner_passkey_id, sa.root_pubkey_hex,
          sa.asset, sa.budget_cap, sa.max_per_order, sa.expires_at, sa.status, sa.created_at,
          case
            when sa.owner_wallet is not null and sa.owner_wallet = (select wallet from session) then
              coalesce((
                select json_agg(d order by d.created_at desc)
                from (
                  select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
                         required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at, created_at
                  from smart_account_delegates
                  where smart_account = sa.contract_id
                ) d
              ), '[]'::json)
            else '[]'::json
          end as delegates
        from (select 1) as _anchor
        left join campaign_smart_accounts sa
          on sa.network_id = ${scope.networkId} and sa.contract_id = ${contractId}
      `
      const row = rows[0]
      if (!row?.session_wallet) {
        return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
      }
      if (!row.contract_id) return c.json({ error: 'Smart account not found' }, 404)
      if (!isSmartAccountOwner(row.owner_wallet ?? null, row.session_wallet)) {
        return c.json({ error: 'FORBIDDEN', message: 'Only the smart-account owner can view this smart account' }, 403)
      }
      return c.json(mapAccount(row as SmartAccountRow, parseDelegatesJson(row.delegates)))
    }
    const caller = await authenticateCaller(c, sql, scope, 'agent_read', {
      resourceId: contractId,
    })
    if (!caller) {
      return c.json({ error: 'AUTH_REQUIRED', message: 'Authenticated wallet session required.' }, 401)
    }
    const rows = await sql<(SmartAccountRow & { delegates: unknown })[]>`
      select sa.contract_id, sa.network_id, sa.owner_wallet, sa.campaign_id, sa.owner_passkey_id, sa.root_pubkey_hex,
             sa.asset, sa.budget_cap, sa.max_per_order, sa.expires_at, sa.status, sa.created_at,
             case
               when sa.owner_wallet is not null and sa.owner_wallet = ${caller} then
                 coalesce((
                   select json_agg(d order by d.created_at desc)
                   from (
                     select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
                            required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at, created_at
                     from smart_account_delegates
                     where smart_account = sa.contract_id
                   ) d
                 ), '[]'::json)
               else '[]'::json
             end as delegates
      from campaign_smart_accounts sa
      where sa.network_id = ${scope.networkId} and sa.contract_id = ${contractId}
    `
    const row = rows[0]
    if (!row) return c.json({ error: 'Smart account not found' }, 404)
    if (!isSmartAccountOwner(row.owner_wallet, caller)) {
      return c.json({ error: 'FORBIDDEN', message: 'Only the smart-account owner can view this smart account' }, 403)
    }
    return c.json(mapAccount(row, parseDelegatesJson(row.delegates)))
  })

  app.post('/', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = createAccountSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid smart account registration payload' }, 400)
    }
    const data = parsed.data
    if (BigInt(data.maxPerOrder) > BigInt(data.budgetCap)) {
      return c.json({ error: 'maxPerOrder cannot exceed budgetCap' }, 400)
    }
    const payloadDigest = createHash('sha256')
      .update(`${data.contractId}:${data.campaignId}:${data.rootPubkeyHex}:${data.asset}:${data.budgetCap}:${data.maxPerOrder}:${data.expiresAt}`)
      .digest('hex')
    const authed = await consumeVerifiedNonce(
      sql,
      {
        nonceId: data.nonceId,
        wallet: data.ownerWallet,
        action: 'register_smart_account',
        resourceId: data.contractId,
        payloadDigest,
        signature: data.authSignature,
      },
      scope,
    )
    if (!authed) {
      return c.json({ error: 'Invalid or expired authorization challenge' }, 401)
    }
    if (options.verifyOnChainAccount) {
      const ok = await options.verifyOnChainAccount(data.contractId, {
        asset: data.asset,
        budgetCap: data.budgetCap,
        maxPerOrder: data.maxPerOrder,
        rootPubkeyHex: data.rootPubkeyHex,
        expiresAt: data.expiresAt,
        campaignId: data.campaignId,
        ownerPasskeyId: data.ownerPasskeyId,
      })
      if (!ok) {
        return c.json({ error: 'On-chain smart account state did not match submitted registration' }, 409)
      }
    }
    const status = Date.parse(data.expiresAt) <= Date.now() ? 'expired' : 'active'
    const inserted = await sql<{ contract_id: string }[]>`
      insert into campaign_smart_accounts (
        contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
        asset, budget_cap, max_per_order, expires_at, status
      )
      values (
        ${data.contractId}, ${scope.networkId}, ${data.ownerWallet}, ${data.campaignId}, ${data.ownerPasskeyId},
        ${data.rootPubkeyHex}, ${data.asset}, ${data.budgetCap}, ${data.maxPerOrder},
        ${data.expiresAt}, ${status}
      )
      on conflict (contract_id) do nothing
      returning contract_id
    `
    if (inserted.length === 0) {
      const existingRows = await sql<SmartAccountRow[]>`
        select contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
               asset, budget_cap, max_per_order, expires_at, status, created_at
        from campaign_smart_accounts
        where network_id = ${scope.networkId} and contract_id = ${data.contractId}
      `
      const existing = existingRows[0]
      if (!existing || !matchesRegistration(existing, scope.networkId, data)) {
        return c.json({ error: 'Smart account contract ID is already registered' }, 409)
      }
      const delegates = await sql<DelegateRow[]>`
        select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
               required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at, created_at
        from smart_account_delegates
        where smart_account = ${data.contractId}
        order by created_at desc
      `
      return c.json(mapAccount(existing, delegates), 200)
    }
    return c.json({
      contractId: data.contractId,
      networkId: scope.networkId,
      ownerWallet: data.ownerWallet,
      campaignId: data.campaignId,
      ownerPasskeyId: data.ownerPasskeyId,
      rootPubkeyHex: data.rootPubkeyHex,
      asset: data.asset,
      budgetCap: data.budgetCap,
      maxPerOrder: data.maxPerOrder,
      expiresAt: data.expiresAt,
      status,
      delegates: [],
    }, 201)
  })

  app.post('/:id/delegates', async (c) => {
    const smartAccount = c.req.param('id')
    if (!StrKey.isValidContract(smartAccount)) {
      return c.json({ error: 'Invalid smart account contract ID' }, 400)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = addDelegateSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid delegate payload' }, 400)
    }
    const data = parsed.data
    if (BigInt(data.maxPerOrder) > BigInt(data.budgetCap)) {
      return c.json({ error: 'Delegate maxPerOrder cannot exceed budgetCap' }, 400)
    }
    const payloadDigest = createHash('sha256')
      .update(`${smartAccount}:${data.delegatePubkey}:${data.role}:${data.budgetCap}:${data.maxPerOrder}:${data.requiredRightsMask}:${data.expiresAt}`)
      .digest('hex')
    const authed = await consumeVerifiedNonce(
      sql,
      {
        nonceId: data.nonceId,
        wallet: data.ownerWallet,
        action: 'add_delegate',
        resourceId: smartAccount,
        payloadDigest,
        signature: data.authSignature,
      },
      scope,
    )
    if (!authed) {
      return c.json({ error: 'Invalid or expired authorization challenge' }, 401)
    }
    const existing = await sql<SmartAccountRow[]>`
      select contract_id, network_id, owner_wallet, campaign_id, owner_passkey_id, root_pubkey_hex,
             asset, budget_cap, max_per_order, expires_at, status, created_at
      from campaign_smart_accounts
      where network_id = ${scope.networkId} and contract_id = ${smartAccount}
    `
    if (!existing[0]) {
      return c.json({ error: 'Smart account not found' }, 404)
    }
    if (!isSmartAccountOwner(existing[0].owner_wallet, data.ownerWallet)) {
      return c.json({ error: 'Only the smart-account owner can add delegates' }, 403)
    }
    if (Date.parse(data.expiresAt) > Date.parse(toIso(existing[0].expires_at)!)) {
      return c.json({ error: 'Delegate expiry cannot exceed campaign smart account expiry' }, 400)
    }
    if (options.verifyOnChainDelegate) {
      const ok = await options.verifyOnChainDelegate(smartAccount, data.delegatePubkey, true)
      if (!ok) {
        return c.json({ error: 'On-chain delegate readback did not confirm active grant' }, 409)
      }
    }
    const existingDelegates = await sql<DelegateRow[]>`
      select id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
             required_rights_mask, human_approval_required_for_private, expires_at, revoked_at, paused_at, created_at
      from smart_account_delegates
      where smart_account = ${smartAccount}
        and delegate_pubkey = ${data.delegatePubkey}
        and revoked_at is null
      order by created_at desc
      limit 1
    `
    if (existingDelegates[0]) {
      return c.json(mapDelegate(existingDelegates[0]), 200)
    }
    const id = data.id ?? randomUUID()
    await sql`
      insert into smart_account_delegates (
        id, smart_account, delegate_pubkey, role, max_per_order, budget_cap,
        required_rights_mask, human_approval_required_for_private, expires_at
      )
      values (
        ${id}, ${smartAccount}, ${data.delegatePubkey}, ${data.role},
        ${data.maxPerOrder}, ${data.budgetCap}, ${data.requiredRightsMask},
        ${data.humanApprovalRequiredForPrivate}, ${data.expiresAt}
      )
    `
    return c.json({
      id,
      smartAccount,
      delegatePubkey: data.delegatePubkey,
      role: data.role,
      maxPerOrder: data.maxPerOrder,
      budgetCap: data.budgetCap,
      requiredRightsMask: data.requiredRightsMask,
      humanApprovalRequiredForPrivate: data.humanApprovalRequiredForPrivate,
      expiresAt: data.expiresAt,
      revokedAt: null,
      active: Date.parse(data.expiresAt) > Date.now(),
    }, 201)
  })

  app.post('/:id/delegates/:delegateId/revoke', async (c) => {
    const smartAccount = c.req.param('id')
    const delegateId = c.req.param('delegateId')
    if (!StrKey.isValidContract(smartAccount) || !z.uuid().safeParse(delegateId).success) {
      return c.json({ error: 'Invalid smart account or delegate ID' }, 400)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = revokeDelegateSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: 'Invalid revoke payload' }, 400)
    }
    const data = parsed.data
    const payloadDigest = createHash('sha256')
      .update(`${smartAccount}:${delegateId}:revoke`)
      .digest('hex')
    const authed = await consumeVerifiedNonce(
      sql,
      {
        nonceId: data.nonceId,
        wallet: data.ownerWallet,
        action: 'revoke_delegate',
        resourceId: delegateId,
        payloadDigest,
        signature: data.authSignature,
      },
      scope,
    )
    if (!authed) {
      return c.json({ error: 'Invalid or expired authorization challenge' }, 401)
    }
    const rows = await sql<(DelegateRow & { owner_wallet: string | null })[]>`
      select d.id, d.smart_account, d.delegate_pubkey, d.role, d.max_per_order, d.budget_cap,
             d.required_rights_mask, d.human_approval_required_for_private, d.expires_at,
             d.revoked_at, d.paused_at, d.created_at, sa.owner_wallet
      from smart_account_delegates d
      join campaign_smart_accounts sa on sa.contract_id = d.smart_account
      where d.id = ${delegateId} and d.smart_account = ${smartAccount} and sa.network_id = ${scope.networkId}
    `
    const row = rows[0]
    if (!row) return c.json({ error: 'Delegate not found' }, 404)
    if (!isSmartAccountOwner(row.owner_wallet, data.ownerWallet)) {
      return c.json({ error: 'Only the smart-account owner can revoke delegates' }, 403)
    }
    if (options.verifyOnChainDelegate) {
      const ok = await options.verifyOnChainDelegate(smartAccount, row.delegate_pubkey, false)
      if (!ok) {
        return c.json({ error: 'On-chain delegate readback has not confirmed revocation yet' }, 409)
      }
    }
    const revokedAt = new Date().toISOString()
    await sql`
      update smart_account_delegates
      set revoked_at = coalesce(revoked_at, ${revokedAt})
      where id = ${delegateId} and smart_account = ${smartAccount}
    `
    return c.json({
      id: delegateId,
      smartAccount,
      delegatePubkey: row.delegate_pubkey,
      revokedAt: toIso(row.revoked_at) ?? revokedAt,
      active: false,
    })
  })

  return app
}
