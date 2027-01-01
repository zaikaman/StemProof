import type { Purchase } from '../../../packages/stellar/src/types.ts'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import type postgres from 'postgres'
import { renderPreview } from './renderPreview.ts'
import { DEPLOYMENTS, TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { consumeVerifiedNonce, type ChallengeScope } from './authNonce.ts'
import type { Storage } from './catalog.ts'
import { InvalidReplacement, normalizeMusicalKey, type validateStem, type validateRecording } from './catalogValidation.ts'

const { networkId } = net

export async function insert(
  sql: postgres.Sql,
  storage: Storage,
  stem: ReturnType<typeof validateStem> | ReturnType<typeof validateRecording>,
  audio: Uint8Array,
  seeded: boolean,
  scope?: ChallengeScope,
) {
  const { grant: g, grantSignature, frames, title, artistName, agreement, genre, bpm, musicalKey, energy, tags } =
    stem
  const checkout = g.checkout
  const epoch = DEPLOYMENTS.find(d => d.checkout === checkout)?.epoch
  if (!epoch) throw Error('Unknown checkout')
  const asset = 'asset' in g && typeof g.asset === 'string' ? g.asset : g.nativeSac
  const mux = 'payeeMuxId' in g && typeof g.payeeMuxId === 'string' ? g.payeeMuxId : null
  const pq = 'pqKeyId' in g && typeof g.pqKeyId === 'string' ? g.pqKeyId : null
  const normalizedKey = musicalKey ? (normalizeMusicalKey(musicalKey) ?? musicalKey) : null
  const id = randomUUID(),
    key = 'catalog/' + id + '.wav'
  const previewKey = 'previews/' + id + '.wav'
  // Overlap original upload to R2 with CPU preview synthesis and hashing.
  const originalPut = storage.put(key, audio)
  originalPut.catch(() => {})
  let previewPut: Promise<void> | undefined
  try {
    const preview = renderPreview(audio, { frames, offset: stem.offset, channels: stem.channels })
    const checksum = createHash('sha256').update(preview).digest('hex')
    previewPut = storage.put(previewKey, preview)
    previewPut.catch(() => {})
    await Promise.all([originalPut, previewPut])
    const save = async (tx: postgres.Sql | postgres.TransactionSql) => {
      if (stem.replacesStemId) {
        const [old] = await tx`select active from catalog_stems where id=${stem.replacesStemId}
          and payee_wallet=${g.payee} and checkout_contract=${checkout} and network_id=${networkId} for update`
        if (!old) throw new InvalidReplacement()
        if (old.active) {
          if (!scope || !stem.unlistAuthorization || !await consumeVerifiedNonce(tx, {
            ...stem.unlistAuthorization, action: 'unlist_stem', resourceId: stem.replacesStemId, wallet: g.payee,
          }, scope)) throw new InvalidReplacement()
          await tx`update catalog_stems set active=false,unlisted_at=now() where id=${stem.replacesStemId}`
        }
      }
      await tx`insert into catalog_stems(id,slot,title,artist_name,genre,bpm,musical_key,energy,tags,musician_key,payee_wallet,source_digest,frames,min_price_stroops,allowed_flags,use_code,valid_from,valid_until,agreement_text,agreement_digest,grant_signature,network_id,checkout_contract,object_key,seeded,replaces_stem_id,preview_object_key,preview_sha256,channels,deployment_epoch,settlement_asset,payee_kind,payee_mux_id,pq_key_id,pq_proof)
values(${id},${g.slot},${title},${artistName},${genre},${bpm ?? null},${normalizedKey},${energy ?? null},${tags}::text[],${g.musician},${g.payee},${g.source},${frames},${g.minPrice},${g.allowedFlags},1,${g.validFrom},${g.validUntil},${agreement},${g.agreementDigest},${grantSignature},${networkId},${checkout},${key},${seeded},${stem.replacesStemId ?? null},${previewKey},${checksum},${stem.channels},${epoch},${asset},${mux === null ? 'classic_g' : 'muxed_w'},${mux},${pq},${"pq" in stem && stem.pq ? JSON.stringify(stem.pq) : null}::text::jsonb)`
    }
    if (stem.replacesStemId) await sql.begin(save)
    else await save(sql)
  } catch (error) {
    await Promise.allSettled(previewPut ? [originalPut, previewPut] : [originalPut])
    // Only remove our fresh upload after confirming that no commit references it.
    const linked = await sql`select 1 from catalog_stems where object_key=${key}`
    if (!linked.length) await Promise.all([storage.remove(key), storage.remove(previewKey)])
    throw error
  }
  return id
}
export async function applyMarketplaceSchema(sql: postgres.Sql) {
  await sql.file(fileURLToPath(new URL('./marketplace-schema.sql', import.meta.url)))
}

export function orderStems(sql: postgres.Sql, stemIds: string[], checkout: string) {
  return sql`select id,grant_signature,source_digest,musician_key,payee_wallet,settlement_asset,payee_mux_id,pq_key_id,deployment_epoch from catalog_stems
    where id = any(${stemIds}::uuid[]) and network_id=${networkId} and checkout_contract=${checkout}`
}

export type ExistingSettlementRow = {
  order_id: string
  payer_wallet: string
  tx_hash: string
  ledger: number
  order_digest: string
  stem_ids: string[]
}

export async function existingSettlement(
  sql: postgres.Sql,
  p: Purchase,
  txHash: string,
): Promise<ExistingSettlementRow[]> {
  return sql<ExistingSettlementRow[]>`select order_id, payer_wallet, tx_hash, ledger, order_digest, stem_ids
    from license_orders
    where (payer_wallet=${p.payer} and order_id=${p.orderId}) or tx_hash=${txHash}`
}

export function matchesSettlement(
  row: ExistingSettlementRow,
  p: Purchase,
  stemIds: string[],
  digest: string,
  txHash: string,
  ledger?: number,
): boolean {
  return (
    row.order_id === p.orderId &&
    row.payer_wallet === p.payer &&
    row.tx_hash === txHash &&
    row.order_digest === digest &&
    Array.isArray(row.stem_ids) &&
    row.stem_ids.length === stemIds.length &&
    row.stem_ids.every((id, i) => id === stemIds[i]) &&
    (ledger === undefined || Number(row.ledger) === ledger)
  )
}

export async function previousSettlement(sql: postgres.Sql, p: Purchase) {
  const [prior] = await sql`select tx_hash,ledger,order_digest from license_orders
    where payer_wallet=${p.payer} and order_id=${p.orderId}`
  return prior
}

export async function recordSettlement(
  sql: postgres.Sql, p: Purchase, stemIds: string[], digest: string, txHash: string, ledger: number,
  provenance: 'rpc_provisional' | 'archive_verified' = 'archive_verified', innerTxHash?: string,
): Promise<{ status: 'recorded' | 'existing' | 'conflict'; ledger: number }> {
  const total = p.items.reduce((n, x) => n + BigInt(x.price), 0n).toString()
  // Campaign terms and buyer labels stay on the producer device.
  const epoch = DEPLOYMENTS.find(d => d.checkout === p.checkout)?.epoch
  if (!epoch) throw Error('Unknown checkout')
  const payouts = p.items.map(({ slot, payee, price, payeeMuxId, pqKeyId }, i) => ({
    slot, stemId: stemIds[i], payee, priceStroops: price, payeeMuxId, pqKeyId, asset: p.asset,
  }))
  // A confirmed settlement records the sale even if a stem was unlisted before
  // registration. Unlisting blocks future checkouts, never a paid license.
  const inserted = await sql<{ order_id: string; ledger: number }[]>`
    insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label,item_payouts,network_id,deployment_epoch,checkout_contract,settlement_asset,settlement_mode,verification_provenance,outer_tx_hash,inner_tx_hash)
    values(${p.orderId},${p.payer},${digest},${txHash},${ledger},${stemIds}::uuid[],${total},'',${JSON.stringify(payouts)}::text::jsonb,${p.networkId},${epoch},${p.checkout},${p.asset ?? p.nativeSac},'plaintext',${provenance},${txHash},${innerTxHash ?? null})
    on conflict do nothing returning order_id, ledger`
  if (inserted.length === 1) {
    return { status: 'recorded', ledger: Number(inserted[0]!.ledger) }
  }
  const rows = await existingSettlement(sql, p, txHash)
  if (rows.length === 1 && matchesSettlement(rows[0]!, p, stemIds, digest, txHash, ledger)) {
    return { status: 'existing', ledger: Number(rows[0]!.ledger) }
  }
  return { status: 'conflict', ledger }
}
