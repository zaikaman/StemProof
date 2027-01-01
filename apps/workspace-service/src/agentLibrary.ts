import type postgres from 'postgres'
import * as wasm from '../../../generated/stemproof.js'
import { arrangementProfile } from '../../../packages/stellar/src/deployment.ts'
import { decodeJsonb, resolveAssetSymbol, toIso, type X402Challenge } from './agentPayPolicy.ts'
import { verifyAgentReceipt } from './agentReceipt.ts'
import { matchesCatalogAgreement, type V4SaCatalog } from './catalogV4Sa.ts'

type Purchase = {
  procurement_id: string
  smart_account: string
  campaign_id: string
  delegate_pubkey: string
  tx_hash: string
  envelope: string
  ledger: number
  bundle: string
  challenge_json: X402Challenge | string
  state: string
  stem_id: string
}

export async function agentLibrary(sql: postgres.Sql, wallet: string, network: string, epoch: string, catalog: V4SaCatalog, id?: string) {
  const rows = await sql<Purchase[]>`
    select p.procurement_id, p.smart_account, p.stem_id, p.tx_hash, p.challenge_json, p.state,
      a.campaign_id, d.delegate_pubkey, r.capture::jsonb->>'envelopeXdr' as envelope, r.ledger, r.bundle
    from agent_procurements p
    join campaign_smart_accounts a on a.contract_id=p.smart_account
    join smart_account_delegates d on d.id=p.delegate_id
    left join receipt_jobs r on r.hash=p.tx_hash and r.profile=${epoch} and r.state='available'
    where a.owner_wallet=${wallet} and p.network_id=${network} and p.tx_hash is not null
      and (${id ?? null}::uuid is null or p.procurement_id=${id ?? null})
    order by p.created_at desc
  `
  return rows.flatMap(row => {
    const challenge = typeof row.challenge_json === 'string' ? JSON.parse(row.challenge_json) as X402Challenge : row.challenge_json
    const base = { id: row.procurement_id, smartAccount: row.smart_account, txHash: row.tx_hash, state: row.state }
    if (row.state === 'approved' && row.envelope && row.bundle) {
      const lines = verifyAgentReceipt(row.envelope, row.tx_hash, row.ledger, Buffer.from(row.bundle),
        row.smart_account, row.delegate_pubkey, row.campaign_id, challenge, arrangementProfile(epoch))
      return lines.map(line => {
        const offering = catalog.findById(line.source)
        if (!offering || !matchesCatalogAgreement(offering, line.agreementDigest)) throw Error('Recording unavailable')
        return { ...base, source: line.source, title: offering.title, artist: offering.artistName,
          price: line.price, flags: Number(line.grantedFlags), until: Number(line.validUntil), frames: offering.frames }
      })
    }
    const pending = challenge.items?.map(line => catalog.findById(line.source)) ??
      catalog.offerings().filter(o => o.title === row.stem_id)
    return pending.flatMap(o => o ? [{ ...base, state: row.state === 'approved' ? 'missing' : row.state,
      source: o.id, title: o.title, artist: o.artistName, price: o.grant.minPrice, flags: 0, until: 0, frames: o.frames }] : [])
  })
}

type PendingCheckoutRow = {
  procurement_id: string
  smart_account: string
  delegate_id: string
  stem_id: string | null
  asset: string | null
  amount_units: string | null
  challenge_json: X402Challenge | string | null
  expires_at: Date | string
  created_at: Date | string
}

export async function pendingAgentCheckouts(
  sql: postgres.Sql,
  wallet: string,
  network: string,
  assetSymbols?: Readonly<Record<string, 'XLM' | 'USDC'>>,
) {
  const rows = await sql<PendingCheckoutRow[]>`
    select p.procurement_id, p.smart_account, p.delegate_id, p.stem_id,
      p.asset, p.amount_units, p.challenge_json, p.expires_at, p.created_at
    from agent_procurements p
    join campaign_smart_accounts a on a.contract_id = p.smart_account
    where a.owner_wallet = ${wallet}
      and p.network_id = ${network}
      and p.state = 'challenged'
      and p.tx_hash is null
      and p.expires_at > now()
    order by p.created_at desc
  `
  return rows.map((row) => {
    const challenge = decodeJsonb<X402Challenge>(row.challenge_json)
    return {
      procurementId: row.procurement_id,
      smartAccount: row.smart_account,
      delegateId: row.delegate_id,
      stemId: row.stem_id,
      asset: row.asset,
      assetSymbol: resolveAssetSymbol(row.asset, assetSymbols),
      amountUnits: row.amount_units,
      sources: challenge?.items?.map((item) => item.source) ?? [],
      expiresAt: toIso(row.expires_at)!,
      createdAt: toIso(row.created_at)!,
    }
  })
}

export function checkedOriginal(catalog: V4SaCatalog, source: string) {
  const wav = catalog.readWav(source)
  if (!wav || JSON.parse(wasm.importRecording(wav)).digest !== source) throw Error('Original does not match receipt')
  return new Uint8Array(wav)
}
