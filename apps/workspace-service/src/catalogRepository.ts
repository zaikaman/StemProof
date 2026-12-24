import type { Purchase } from '../../../packages/stellar/src/types.ts'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import type postgres from 'postgres'
import { synthesizePreviewWav } from './previewAudio.ts'
import { TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { consumeVerifiedNonce } from './authNonce.ts'
import type { Storage } from './catalog.ts'
import { InvalidReplacement, normalizeMusicalKey, type validateStem, type validateRecording } from './catalogValidation.ts'

const { networkId } = net

export async function insert(
  sql: postgres.Sql,
  storage: Storage,
  stem: ReturnType<typeof validateStem> | ReturnType<typeof validateRecording>,
  audio: Uint8Array,
  seeded: boolean,
) {
  const { grant: g, grantSignature, frames, title, artistName, agreement, genre, bpm, musicalKey, energy, tags } =
    stem
  const checkout = g.checkout
  const normalizedKey = musicalKey ? (normalizeMusicalKey(musicalKey) ?? musicalKey) : null
  const id = randomUUID(),
    key = 'catalog/' + id + '.wav'
  const previewKey = 'previews/' + id + '.wav'
  const preview = synthesizePreviewWav(audio)
  const checksum = createHash('sha256').update(preview).digest('hex')
  try {
    await Promise.all([storage.put(key, audio), storage.put(previewKey, preview)])
    const save = async (tx: postgres.Sql | postgres.TransactionSql) => {
      if (stem.replacesStemId) {
        const [old] = await tx`select active from catalog_stems where id=${stem.replacesStemId}
          and payee_wallet=${g.payee} and checkout_contract=${checkout} and network_id=${networkId} for update`
        if (!old) throw new InvalidReplacement()
        if (old.active) {
          if (!stem.unlistAuthorization || !await consumeVerifiedNonce(tx, {
            ...stem.unlistAuthorization, action: 'unlist_stem', resourceId: stem.replacesStemId, wallet: g.payee,
          })) throw new InvalidReplacement()
          await tx`update catalog_stems set active=false,unlisted_at=now() where id=${stem.replacesStemId}`
        }
      }
      await tx`insert into catalog_stems(id,slot,title,artist_name,genre,bpm,musical_key,energy,tags,musician_key,payee_wallet,source_digest,frames,min_price_stroops,allowed_flags,use_code,valid_from,valid_until,agreement_text,agreement_digest,grant_signature,network_id,checkout_contract,object_key,seeded,replaces_stem_id,preview_object_key,preview_sha256,channels)
values(${id},${g.slot},${title},${artistName},${genre},${bpm ?? null},${normalizedKey},${energy ?? null},${tags}::text[],${g.musician},${g.payee},${g.source},${frames},${g.minPrice},${g.allowedFlags},1,${g.validFrom},${g.validUntil},${agreement},${g.agreementDigest},${grantSignature},${networkId},${checkout},${key},${seeded},${stem.replacesStemId ?? null},${previewKey},${checksum},${"channels" in stem ? stem.channels : 1})`
    }
    if (stem.replacesStemId) await sql.begin(save)
    else await save(sql)
  } catch (error) {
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
  return sql`select id,grant_signature,source_digest,musician_key,payee_wallet from catalog_stems
    where id = any(${stemIds}::uuid[]) and network_id=${networkId} and checkout_contract=${checkout}`
}

export async function previousSettlement(sql: postgres.Sql, p: Purchase) {
  const [prior] = await sql`select tx_hash,ledger,order_digest from license_orders
    where payer_wallet=${p.payer} and order_id=${p.orderId}`
  return prior
}

export async function recordSettlement(
  sql: postgres.Sql, p: Purchase, stemIds: string[], digest: string, txHash: string, ledger: number,
) {
  const total = p.items.reduce((n, x) => n + BigInt(x.price), 0n).toString()
  // Campaign terms and buyer labels stay on the producer device.
  const payouts = p.items.map(({ slot, payee, price }, i) => ({
    slot, stemId: stemIds[i], payee, priceStroops: price,
  }))
  // A confirmed settlement records the sale even if a stem was unlisted before
  // registration. Unlisting blocks future checkouts, never a paid license.
  const saved = await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label,item_payouts)
    values(${p.orderId},${p.payer},${digest},${txHash},${ledger},${stemIds}::uuid[],${total},'',${JSON.stringify(payouts)}::text::jsonb)
    on conflict(payer_wallet,order_id) do update set tx_hash=excluded.tx_hash
    where license_orders.tx_hash=excluded.tx_hash and license_orders.order_digest=excluded.order_digest returning order_id`
  return saved.length > 0
}
