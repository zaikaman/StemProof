import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { checksum } from '../../studio/src/supervisor/clap.ts'
import { vectors } from './vectors.ts'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import type postgres from 'postgres'
import { studioIdentity } from './studioSync.ts'
import { analyze, attachment, checkMedia, InvalidMedia } from './media.ts'
import { Refused, checkPlannerPolicy, generate, turn, type Gateway } from './planner.ts'
import { computeSpend, evaluateDelegatePolicy, type AgentPayRouteOptions } from './agentPay.ts'

const encoderFile = new URL('../../../target/clap/' + checksum, import.meta.url)

const limits = { daily: 50, guest: 5, wallet: 15, concurrent: 3, timeout: 45000 }
const sign = (key: string, data: string) =>
  createHmac('sha256', key)
    .update('supervisor:' + data)
    .digest('hex')
function guestActor(key: string, token = '') {
  const match = /^(\d{13}\.[a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(token)
  if (
    !match ||
    Number(token.slice(0, 13)) <= Date.now() ||
    !timingSafeEqual(Buffer.from(sign(key, match[1]!)), Buffer.from(match[2]!))
  )
    return
  return match[2]
}

const SUPERVISOR_CLEANUP_INTERVAL_MS = 10 * 60_000
const nextCleanupBySql = new WeakMap<postgres.Sql, number>()

export async function reserve(sql: postgres.Sql, id: string, actor: string, wallet: boolean) {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('stemproof.supervisor'))`
    const now = Date.now()
    if (now >= (nextCleanupBySql.get(sql) ?? 0)) {
      await tx`delete from supervisor_calls where started < now() - interval '2 days'`
      nextCleanupBySql.set(sql, now + SUPERVISOR_CLEANUP_INTERVAL_MS)
    }
    const [usage] = await tx`
      select count(*) filter(where id=${id}) as duplicate,
        count(*) filter(where started >= date_trunc('day',now(),'UTC')) as total,
        count(*) filter(where actor=${actor} and started >= date_trunc('day',now(),'UTC')) as personal,
        count(*) filter(where running and started > now()-interval '60 seconds') as busy,
        count(*) filter(where actor=${actor} and running and started > now()-interval '60 seconds') as mine
      from supervisor_calls`
    if (!usage) throw Error()
    if (+usage.duplicate) return 'duplicate'
    if (+usage.total >= limits.daily || +usage.personal >= (wallet ? limits.wallet : limits.guest)) return 'quota'
    if (+usage.busy >= limits.concurrent || +usage.mine) return 'busy'
    await tx`insert into supervisor_calls(id,actor) values(${id},${actor})`
    return null
  })
}

export function supervisor(
  sql: postgres.Sql,
  origin: string,
  config?: Gateway,
  shutdown = new AbortController().signal,
  options: { networkId?: string; readChainCounters?: AgentPayRouteOptions['readChainCounters'] } = {},
) {
  const app = new Hono()
  app.onError((_, c) => c.json({ error: 'unavailable' }, 503))
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    const source = c.req.header('Origin')
    if (source && source !== origin) return c.json({ error: 'origin' }, 403)
    await next()
  })
  app.use('*', cors({ origin, maxAge: 600 }))
  app.get('/capabilities', (c) => {
    if (!config)
      return c.json({
        enabled: false,
        diagnostic: 'Supervisor is not available right now.',
      })
    const current = c.req.header('X-Supervisor-Session')
    const seed = Date.now() + 3600000 + '.' + randomUUID()
    const guest = guestActor(config.key, current) ? current : seed + '.' + sign(config.key, seed)
    return c.json({
      enabled: true,
      guest,
      limits,
      agentX402: true,
      protocol: 'x402-stellar/1',
      actions: [
        'chat',
        'search',
        'preview',
        'agent',
        'critique',
        'document',
        ...(config.video ? ['video'] : []),
        'frames',
        'artwork',
      ],
    })
  })
  app.get('/vectors', async (c) => (config ? c.json(await vectors(sql)) : c.notFound()))
  app.get('/encoder/' + checksum, async (c) => {
    if (!config) return c.notFound()
    const info = await stat(encoderFile)
    if (!info.isFile()) throw Error('Invalid encoder asset')
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(info.size),
      'X-Content-Type-Options': 'nosniff',
    }
    if (c.req.method === 'HEAD') return c.body(null, 200, headers)
    const stream = Readable.toWeb(createReadStream(encoderFile)) as ReadableStream<Uint8Array>
    return c.body(stream, 200, headers)
  })
  app.get('/session', async (c) => {
    if (!config || !(await studioIdentity(sql, c.req.header('Authorization'))))
      return c.json({ error: 'session' }, 401)
    return c.body(null, 204)
  })
  app.post('/media', bodyLimit({ maxSize: 4100000, onError: (c) => c.json({ error: 'size' }, 413) }))
  app.post('/turn', bodyLimit({ maxSize: 16384, onError: (c) => c.json({ error: 'size' }, 413) }))
  app.post('/:operation', async (c) => {
    const media = c.req.param('operation') === 'media'
    if (!media && c.req.param('operation') !== 'turn') return c.notFound()
    if (!config) return c.json({ error: 'disabled' }, 503)
    if (!c.req.header('Content-Type')?.startsWith('application/json')) return c.json({ error: 'format' }, 415)
    const parsed = (media ? attachment : turn).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'input' }, 400)
    const input = parsed.data
    const auth = c.req.header('Authorization')
    const owner = auth ? await studioIdentity(sql, auth) : undefined
    if (!owner && (auth || 'kind' in input || !['search', 'chat'].includes(input.action))) return c.json({ error: 'session' }, 401)
    const actor = owner
      ? sign(config.key, owner.wallet)
      : guestActor(config.key, c.req.header('X-Supervisor-Session'))
    if (!actor) return c.json({ error: 'session' }, 401)
    if ('kind' in input && input.kind === 'video' && !config.video) return c.json({ error: 'disabled' }, 503)
    if (!('kind' in input) && input.action === 'agent' && input.agentPolicy) {
      if (!owner) {
        return c.json({ error: 'session', message: 'Wallet session required for bounded agent execution.' }, 401)
      }
      const localCheck = checkPlannerPolicy(input.agentPolicy)
      if (!localCheck.allowed) {
        return c.json(
          {
            error: 'HUMAN_APPROVAL_REQUIRED',
            code: 'HUMAN_APPROVAL_REQUIRED',
            reason: localCheck.reason,
            message: localCheck.message,
          },
          409,
        )
      }
      const [joined] = await sql<{
        network_id: string
        contract_id: string
        owner_wallet: string | null
        asset: string
        budget_cap: string
        max_per_order: string
        expires_at: Date | string
        status: 'active' | 'expired' | 'revoked'
        d_id: string | null
        d_delegate_pubkey: string | null
        d_role: 'editor' | 'supervisor_agent' | null
        d_max_per_order: string | null
        d_budget_cap: string | null
        d_required_rights_mask: number | null
        d_human_approval_required_for_private: boolean | null
        d_expires_at: Date | string | null
        d_revoked_at: Date | string | null
        d_paused_at: Date | string | null
      }[]>`
        select sa.network_id, sa.contract_id, sa.owner_wallet, sa.asset, sa.budget_cap, sa.max_per_order,
               sa.expires_at, sa.status,
               d.id as d_id, d.delegate_pubkey as d_delegate_pubkey, d.role as d_role,
               d.max_per_order as d_max_per_order, d.budget_cap as d_budget_cap,
               d.required_rights_mask as d_required_rights_mask,
               d.human_approval_required_for_private as d_human_approval_required_for_private,
               d.expires_at as d_expires_at, d.revoked_at as d_revoked_at, d.paused_at as d_paused_at
        from campaign_smart_accounts sa
        left join smart_account_delegates d
          on d.id = ${input.agentPolicy.delegateId} and d.smart_account = sa.contract_id
        where sa.contract_id = ${input.agentPolicy.smartAccount}
          and (${options.networkId ?? null}::text is null or sa.network_id = ${options.networkId ?? null}::text)
      `
      if (!joined) {
        return c.json(
          {
            error: 'HUMAN_APPROVAL_REQUIRED',
            code: 'HUMAN_APPROVAL_REQUIRED',
            reason: 'account_inactive',
            message: 'Campaign smart account was not found for this network.',
          },
          409,
        )
      }
      if (!joined.owner_wallet || joined.owner_wallet !== owner.wallet) {
        return c.json(
          { error: 'FORBIDDEN', message: 'Authenticated wallet does not own this campaign smart account.' },
          403,
        )
      }
      if (!joined.d_id) {
        return c.json(
          {
            error: 'HUMAN_APPROVAL_REQUIRED',
            code: 'HUMAN_APPROVAL_REQUIRED',
            reason: 'delegate_revoked',
            message: 'Supervisor agent delegate was not found for this campaign smart account.',
          },
          409,
        )
      }
      const [chain, localSpend] = await Promise.all([
        options.readChainCounters?.(joined.contract_id, joined.asset, joined.d_delegate_pubkey!),
        computeSpend(sql, joined.network_id, joined.contract_id, joined.d_id, null),
      ])
      if (options.readChainCounters && !chain) return c.json({ error: 'BUDGET_UNAVAILABLE' }, 503)
      const spend = chain
        ? {
            accountSpentUnits: String(
              chain.account > BigInt(localSpend.accountSpentUnits)
                ? chain.account
                : BigInt(localSpend.accountSpentUnits),
            ),
            spentUnits: String(
              chain.delegate > BigInt(localSpend.spentUnits)
                ? chain.delegate
                : BigInt(localSpend.spentUnits),
            ),
          }
        : localSpend
      const toIso = (v: Date | string | null) => (v === null ? null : v instanceof Date ? v.toISOString() : v)
      const decision = evaluateDelegatePolicy({
        accountStatus: joined.status,
        accountExpiresAt: toIso(joined.expires_at)!,
        accountBudgetCap: joined.budget_cap,
        accountMaxPerOrder: joined.max_per_order,
        delegateRole: joined.d_role!,
        delegateRevokedAt: chain?.active === false ? new Date().toISOString() : toIso(joined.d_revoked_at),
        delegatePausedAt: toIso(joined.d_paused_at),
        delegateExpiresAt: toIso(joined.d_expires_at)!,
        delegateBudgetCap: joined.d_budget_cap!,
        delegateMaxPerOrder: joined.d_max_per_order!,
        delegateRequiredRightsMask: joined.d_required_rights_mask!,
        humanApprovalRequiredForPrivate: joined.d_human_approval_required_for_private!,
        ...spend,
        requestedAmountUnits: input.agentPolicy.requestedAmountUnits ?? '0',
        requestedRightsMask: input.agentPolicy.requestedRightsMask ?? joined.d_required_rights_mask!,
        privateOffer: input.agentPolicy.privateOffer,
        rightsEscalation: input.agentPolicy.rightsEscalation,
      })
      if (!decision.allowed) {
        return c.json(
          {
            error: 'HUMAN_APPROVAL_REQUIRED',
            code: 'HUMAN_APPROVAL_REQUIRED',
            reason: decision.reason,
            message: decision.message,
            remainingCapUnits: decision.remainingCapUnits,
          },
          409,
        )
      }
    }
    const signal = AbortSignal.any([shutdown, c.req.raw.signal, AbortSignal.timeout(limits.timeout)])
    const denied = await reserve(sql, input.id, actor, !!owner)
    if (denied) return c.json({ error: denied }, denied === 'duplicate' ? 409 : 429)
    let tokens: number | null = null
    try {
      signal.throwIfAborted()
      if ('kind' in input) await checkMedia(input, signal)
      signal.throwIfAborted()
      const result = 'kind' in input ? await analyze(config, input, signal) : await generate(config, input, signal)
      tokens =
        Number.isSafeInteger(result.tokens) && result.tokens >= 0 && result.tokens < 1000000 ? result.tokens : null
      signal.throwIfAborted()
      if (owner && !(await studioIdentity(sql, auth))) return c.json({ error: 'session' }, 401)
      return c.json({ id: input.id, proposal: result.proposal })
    } catch (e) {
      if (e instanceof InvalidMedia) return c.json({ error: 'media' }, 422)
      if (e instanceof Refused) return c.json({ error: 'refused' }, 422)
      return signal.aborted ? c.json({ error: 'timeout' }, 504) : c.json({ error: 'provider' }, 502)
    } finally {
      await sql`update supervisor_calls set running=false,tokens=${tokens} where id=${input.id}`
    }
  })
  return app
}
