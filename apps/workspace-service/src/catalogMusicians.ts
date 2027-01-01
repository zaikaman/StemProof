import { createHash } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import type { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { TESTNET_USDC } from '../../../packages/stellar/src/assets.ts'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import {
  formatStemRow,
  parseOptionalPage,
  setPageHeaders,
  uuid,
  type RawStemRow,
} from './catalogTrust.ts'
import { authorization, label, shortText, wallet } from './catalogValidation.ts'

export function mountMusicianAndReportRoutes(
  app: Hono,
  sql: postgres.Sql,
  ctx: {
    scope: ChallengeScope
    checkout: string
    networkId: string
    nativeSac: string
    profile: string
    assets: boolean
    invalidateStems: () => void
  },
) {
  const { scope, checkout, networkId, nativeSac, profile, assets, invalidateStems } = ctx
  const operator = (account: string) => process.env.REPORT_OPERATORS?.split(',').map(x => x.trim()).includes(account)
  const reportQuery = authorization.extend({
    wallet,
    limit: z.int().min(1).max(100).optional(),
    offset: z.int().min(0).max(1_000_000).optional(),
  })

  app.post('/api/v2/reports', async c => {
    const { limit: take, offset: skip, ...proof } = reportQuery.parse(await c.req.json().catch(() => null))
    if (!await consumeVerifiedNonce(sql, { ...proof, action: 'list_reports', resourceId: proof.wallet }, scope)) return c.json({ error: 'Unauthorized' }, 403)
    if (take !== undefined || skip !== undefined) {
      const limit = take ?? 10
      const offset = skip ?? 0
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reporter_wallet=${proof.wallet} and s.checkout_contract=${checkout} and s.network_id=${networkId}`
      const reports = await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.reviewed_at,r.resolution
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reporter_wallet=${proof.wallet} and s.checkout_contract=${checkout} and s.network_id=${networkId}
        order by r.submitted_at desc,r.id limit ${limit} offset ${offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), offset, reports.length)
      return c.json({ reports, operator: !!operator(proof.wallet) })
    }
    const reports = await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.reviewed_at,r.resolution
      from recording_reports r join catalog_stems s on s.id=r.stem_id
      where r.reporter_wallet=${proof.wallet} and s.checkout_contract=${checkout} and s.network_id=${networkId}
      order by r.submitted_at desc,r.id`
    return c.json({ reports, operator: !!operator(proof.wallet) })
  })

  app.post('/api/v2/reports/queue', async c => {
    const { limit: take, offset: skip, ...proof } = reportQuery.parse(await c.req.json().catch(() => null))
    if (!operator(proof.wallet) || !await consumeVerifiedNonce(sql, { ...proof, action: 'review_reports', resourceId: proof.wallet }, scope)) return c.json({ error: 'Unauthorized' }, 403)
    if (take !== undefined || skip !== undefined) {
      const limit = take ?? 10
      const offset = skip ?? 0
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reviewed_at is null and s.checkout_contract=${checkout} and s.network_id=${networkId}`
      const rows = await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.statement,r.reporter_wallet
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reviewed_at is null and s.checkout_contract=${checkout} and s.network_id=${networkId}
        order by r.submitted_at,r.id limit ${limit} offset ${offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), offset, rows.length)
      return c.json(rows)
    }
    return c.json(await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.statement,r.reporter_wallet
      from recording_reports r join catalog_stems s on s.id=r.stem_id
      where r.reviewed_at is null and s.checkout_contract=${checkout} and s.network_id=${networkId}
      order by r.submitted_at,r.id`)
  })

  app.post('/api/v2/reports/:id/close', async c => {
    const id = uuid.parse(c.req.param('id'))
    const { resolution, internal, ...proof } = authorization.extend({ wallet, resolution: shortText(1500), internal: shortText(1500) }).parse(await c.req.json().catch(() => null))
    const resourceId = id + '/' + createHash('sha256').update(JSON.stringify([resolution, internal])).digest('hex')
    if (!operator(proof.wallet) || !await consumeVerifiedNonce(sql, { ...proof, action: 'close_report', resourceId }, scope)) return c.json({ error: 'Unauthorized' }, 403)
    const [closed] = await sql`update recording_reports r set reviewed_at=now(),reviewed_by=${proof.wallet},resolution=${resolution},internal_note=${internal}
      from catalog_stems s where r.id=${id} and r.reviewed_at is null and r.stem_id=s.id
      and s.checkout_contract=${checkout} and s.network_id=${networkId} returning r.id`
    return closed ? c.json(closed) : c.json({ error: 'Unavailable or already reviewed' }, 409)
  })

  app.post('/api/v2/stems/:id/report', async c => {
    const id = uuid.parse(c.req.param('id'))
    const { statement, ...proof } = authorization.extend({ wallet, statement: shortText(1500) })
      .parse(await c.req.json().catch(() => null))
    const resourceId = id + '/' + createHash('sha256').update(statement).digest('hex')
    if (!await consumeVerifiedNonce(sql, { ...proof, action: 'report_recording', resourceId }, scope))
      return c.json({ error: 'Invalid authorization' }, 403)
    const [row] = await sql`insert into recording_reports(stem_id,reporter_wallet,statement)
      select id,${proof.wallet},${statement} from catalog_stems
      where id=${id} and checkout_contract=${checkout} and network_id=${networkId}
      on conflict do nothing returning id`
    return row ? c.json(row, 201) : c.json({ error: 'Unavailable recording or existing report' }, 409)
  })

  app.post('/api/v2/stems/:id/unlist', async c => {
    const id = uuid.parse(c.req.param('id'))
    const input = authorization.extend({ wallet }).parse(await c.req.json().catch(() => null))
    if (!await consumeVerifiedNonce(sql, { ...input, action: 'unlist_stem', resourceId: id }, scope))
      return c.json({ error: 'Invalid authorization' }, 403)
    const changed = await sql`update catalog_stems set active=false, unlisted_at=now()
      where id=${id} and active and (payee_wallet=${input.wallet} or (payee_kind='muxed_w' and musician_key=${Buffer.from(StrKey.decodeEd25519PublicKey(input.wallet)).toString('hex')}))
      and checkout_contract=${checkout} and network_id=${networkId} returning id`
    if (!changed.length) return c.json({ error: 'Not an active listing for this wallet' }, 403)
    invalidateStems()
    return c.json({ id, active: false })
  })

  const parseMusicianWallet = (raw: string) => {
    const parsed = wallet.safeParse(raw)
    if (!parsed.success || !StrKey.isValidEd25519PublicKey(parsed.data)) return null
    return parsed.data
  }

  app.put('/api/v2/musicians/:wallet', async c => {
    const account = parseMusicianWallet(c.req.param('wallet'))
    if (!account) return c.json({ error: 'Invalid wallet address. Expected a Stellar public key (G...).' }, 400)
    const { displayName, bio, genres, ...proof } = authorization.extend({
      displayName: label, bio: z.string().trim().max(500).regex(/^\P{Cc}*$/u),
      genres: z.array(shortText(40)).max(8),
    }).parse(await c.req.json().catch(() => null))
    if (!await consumeVerifiedNonce(sql, { ...proof, wallet: account, action: 'update_profile', resourceId: account }, scope))
      return c.json({ error: 'Invalid authorization' }, 403)
    await sql`insert into musician_profiles(wallet,display_name,bio,genres)
      values(${account},${displayName},${bio},${genres}::text[])
      on conflict(wallet) do update set display_name=excluded.display_name,bio=excluded.bio,
        genres=excluded.genres,updated_at=now()`
    return c.json({ wallet: account, displayName, bio, genres })
  })

  async function musician(targetWallet: string, all: boolean) {
    const [profileRow] = await sql<{
      wallet: string
      displayName: string
      bio: string
      genres: string[]
      updatedAt: Date | string
    }[]>`
      select wallet, display_name as "displayName", bio, genres, updated_at as "updatedAt"
      from musician_profiles
      where wallet = ${targetWallet}
    `
    const owner = Buffer.from(StrKey.decodeEd25519PublicKey(targetWallet)).toString('hex')
    const rawStems = await sql<RawStemRow[]>`
      select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",pq_proof as pq,replaces_stem_id as "replacesStemId",created_at as "createdAt",
        channels, json_strip_nulls(json_build_object('asset',case when deployment_epoch=${profile} and ${assets}::boolean then settlement_asset end,'payeeMuxId',payee_mux_id,'pqKeyId',pq_key_id,'networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest)) as "grant"
      from catalog_stems
      where checkout_contract=${checkout}
        and network_id=${networkId}
        and (payee_wallet=${targetWallet} or (payee_kind='muxed_w' and musician_key=${owner}))
        and (${all}::boolean or (active = true
          and valid_from<=extract(epoch from now())
          and valid_until>extract(epoch from now())))
      order by created_at desc,id
    `
    const stems = rawStems.map(formatStemRow)
    const genres = profileRow
      ? profileRow.genres
      : Array.from(new Set(stems.map((s) => s.genre).filter(Boolean)))
    return {
      exists: Boolean(profileRow || stems.length),
      profile: {
        wallet: targetWallet,
        displayName: profileRow?.displayName ?? stems[0]?.artistName ?? 'Musician',
        bio: profileRow?.bio ?? '',
        genres,
        updatedAt: profileRow?.updatedAt
          ? profileRow.updatedAt instanceof Date
            ? profileRow.updatedAt.toISOString()
            : String(profileRow.updatedAt)
          : null,
      },
      stems,
    }
  }

  app.get('/api/v2/musicians/:wallet', async (c) => {
    const targetWallet = parseMusicianWallet(c.req.param('wallet'))
    if (!targetWallet) return c.json({ error: 'Invalid wallet address. Expected a Stellar public key (G...).' }, 400)
    const page = parseOptionalPage((k) => c.req.query(k), 12)
    const { profile: musicianProfile, stems, exists } = await musician(targetWallet, false)
    if (!exists) return c.json({ error: 'Musician not found' }, 404)
    const ownerKey = Buffer.from(StrKey.decodeEd25519PublicKey(targetWallet)).toString('hex')
    const [salesAgg] = await sql<{ count: number }[]>`
      select count(*)::int as count from license_orders o
      join catalog_stems s on s.id = any(o.stem_ids)
      where (s.payee_wallet = ${targetWallet} or (s.payee_kind = 'muxed_w' and s.musician_key = ${ownerKey})) and o.payer_wallet <> ${targetWallet}
      and s.network_id=${networkId} and s.checkout_contract=${checkout} and o.checkout_contract=${checkout}
    `
    const pagedStems = page ? stems.slice(page.offset, page.offset + page.limit) : stems
    if (page) setPageHeaders(c, stems.length, page.offset, pagedStems.length)
    c.header('Cache-Control', 'no-store')
    return c.json({
      profile: musicianProfile,
      stems: pagedStems,
      stats: {
        activeCount: stems.length,
        totalSalesCount: Number(salesAgg?.count ?? 0),
      },
    })
  })

  app.get('/api/v2/musicians/:wallet/dashboard', async c => {
    const account = parseMusicianWallet(c.req.param('wallet'))
    if (!account) return c.json({ error: 'Invalid wallet address. Expected a Stellar public key (G...).' }, 400)
    const listingsPage = parseOptionalPage((k) => c.req.query(k === 'limit' ? 'listingsLimit' : 'listingsOffset'), 10)
    const salesPage = parseOptionalPage((k) => c.req.query(k === 'limit' ? 'salesLimit' : 'salesOffset'), 10)
    const { profile: musicianProfile, stems } = await musician(account, true)
    const sales = await sql<{ asset: string, payeeMuxId?: string | null, stemId: string, priceStroops: string, txHash: string, ledger: number,
      orderId: string, stemTitle: string, buyerWallet: string, createdAt: Date }[]>`
      select o.order_id as "orderId", o.tx_hash as "txHash", o.ledger, s.id as "stemId",
        coalesce(o.settlement_asset,${nativeSac}) as asset, p->>'payeeMuxId' as "payeeMuxId",
        s.title as "stemTitle", p->>'priceStroops' as "priceStroops",
        o.payer_wallet as "buyerWallet", o.created_at as "createdAt"
      from license_orders o cross join lateral jsonb_array_elements(o.item_payouts) p
      join catalog_stems s on s.id=(p->>'stemId')::uuid
      where (s.payee_wallet=${account} or (s.payee_kind='muxed_w' and s.musician_key=${Buffer.from(StrKey.decodeEd25519PublicKey(account)).toString('hex')})) and p->>'payee'=s.payee_wallet and o.payer_wallet<>${account}
        and s.network_id=${networkId}
        and s.checkout_contract=${checkout}
        and o.checkout_contract=${checkout}
        and (p->>'priceStroops')::numeric > 0
      order by o.ledger desc, o.created_at desc, o.order_id, s.slot, s.id`
    type AssetCode = 'XLM' | 'USDC'
    const earned: Record<AssetCode, bigint> = { XLM: 0n, USDC: 0n }
    const totals = new Map<string, { count: number, salesByAsset: Record<AssetCode, number>, earnedByAsset: Record<AssetCode, bigint> }>()
    for (const sale of sales) {
      if (sale.asset !== nativeSac && sale.asset !== TESTNET_USDC.contractId) throw Error('Unknown settlement asset')
      const symbol: AssetCode = sale.asset === nativeSac ? 'XLM' : 'USDC'
      const amount = BigInt(sale.priceStroops)
      const tally = totals.get(sale.stemId) ?? { count: 0, salesByAsset: { XLM: 0, USDC: 0 }, earnedByAsset: { XLM: 0n, USDC: 0n } }
      tally.count++
      tally.salesByAsset[symbol]++
      tally.earnedByAsset[symbol] += amount
      earned[symbol] += amount
      totals.set(sale.stemId, tally)
    }
    const listings = stems.map(stem => {
      const tally = totals.get(stem.id)
      const asset: AssetCode = stem.grant.asset === TESTNET_USDC.contractId ? 'USDC' : 'XLM'
      return {
        ...stem,
        salesCount: tally?.count ?? 0,
        earnedStroops: String(tally?.earnedByAsset[asset] ?? 0n),
        earnedByAsset: {
          XLM: String(tally?.earnedByAsset.XLM ?? 0n),
          USDC: String(tally?.earnedByAsset.USDC ?? 0n),
        },
      }
    })
    const rankByAsset = (symbol: AssetCode) =>
      listings
        .filter(s => (totals.get(s.id)?.salesByAsset[symbol] ?? 0) > 0)
        .map(s => {
          const tally = totals.get(s.id)!
          return {
            ...s,
            asset: symbol,
            salesCount: tally.salesByAsset[symbol],
            earnedStroops: String(tally.earnedByAsset[symbol]),
          }
        })
        .sort((a, b) => {
          const aEarned = BigInt(a.earnedStroops)
          const bEarned = BigInt(b.earnedStroops)
          if (aEarned !== bEarned) return aEarned > bEarned ? -1 : 1
          if (b.salesCount !== a.salesCount) return b.salesCount - a.salesCount
          return a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id, 'en')
        })
        .slice(0, 3)
    const bestSellersByAsset = {
      XLM: rankByAsset('XLM'),
      USDC: rankByAsset('USDC'),
    }
    const pagedListings = listingsPage ? listings.slice(listingsPage.offset, listingsPage.offset + listingsPage.limit) : listings
    const pagedSales = salesPage ? sales.slice(salesPage.offset, salesPage.offset + salesPage.limit) : sales
    c.header('Cache-Control', 'no-store')
    return c.json({
      wallet: account,
      profile: musicianProfile,
      listings: pagedListings,
      bestSellers: bestSellersByAsset.XLM,
      bestSellersByAsset,
      sales: pagedSales,
      totalListingsCount: listings.length,
      totalEarnedStroops: earned.XLM.toString(),
      totalsByAsset: { XLM: String(earned.XLM), USDC: String(earned.USDC) },
      totalSalesCount: sales.length,
    })
  })
}
