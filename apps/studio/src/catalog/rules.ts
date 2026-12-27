import { termsDigest } from '@stemproof/generated/stemproof.js'
import { unhex } from '../keys/keyfile'
import { StrKey, TESTNET_USDC } from '@stemproof/stellar'
import type { Stem } from './api'
import { totalStroops, type AssetSymbol } from '../orders/money'
import type { Arrangement } from '../orders/project'

const encJson = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const toHex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')

export function musicianAddress(grant: { musician: string; payee: string }) {
  return grant.payee.startsWith('W') ? StrKey.encodeEd25519PublicKey(unhex(grant.musician)) : grant.payee
}

export function assetSymbolFor(input?: { asset?: string | null | undefined; nativeSac?: string | null | undefined }): AssetSymbol {
  if (input?.asset && input.asset === TESTNET_USDC.contractId) return 'USDC'
  return 'XLM'
}

export function hasMixedAssets(stems: readonly { grant: { asset?: string | null | undefined; nativeSac?: string | null | undefined } }[]): boolean {
  return new Set(stems.map((s) => assetSymbolFor(s.grant))).size > 1
}

export function isSelfOwned(stem: { grant: { payee: string } }, payer?: string): boolean {
  return Boolean(payer && stem.grant.payee === payer)
}

export function effectivePriceStroops(stem: Pick<Stem, 'grant'>, payer?: string): string {
  return isSelfOwned(stem, payer) ? '0' : stem.grant.minPrice
}

/** A recording needs both distribution and source handoff rights to enter checkout. */
export function isPreviewOnly(stem: { grant: { allowedFlags: number } }): boolean {
  return (stem.grant.allowedFlags & 3) !== 3 || Boolean(stem.grant.allowedFlags & 128)
}

export interface PricingSummary {
  slots: { slot: number; selfOwned: boolean; priceStroops: string }[]
  paidCount: number
  selfCount: number
  totalStroops: bigint
  overflow: boolean
}

export function pricingSummary(stems: readonly Pick<Stem, 'grant'>[], payer?: string): PricingSummary {
  let paidCount = 0
  let selfCount = 0
  const slots = stems.map((stem, index) => {
    const selfOwned = isSelfOwned(stem, payer)
    const priceStroops = selfOwned ? '0' : stem.grant.minPrice
    if (selfOwned) selfCount++
    else paidCount++
    return {
      slot: index,
      selfOwned,
      priceStroops,
    }
  })
  try {
    const total = totalStroops(slots.map((s) => s.priceStroops))
    return { slots, paidCount, selfCount, totalStroops: total, overflow: false }
  } catch {
    return { slots, paidCount, selfCount, totalStroops: 0n, overflow: true }
  }
}

export function selectionWarnings(stems: readonly Pick<Stem, 'grant'>[], payer?: string): string[] {
  const messages: string[] = []
  if (hasMixedAssets(stems)) {
    messages.push('Mixed currencies (XLM and USDC). Swap recordings so every stem uses one currency.')
  }
  if (new Set(stems.map((s) => s.grant.source)).size !== stems.length) {
    messages.push('Choose three different recordings.')
  }
  let duplicateExternal = false
  for (let i = 0; i < stems.length && !duplicateExternal; i++) {
    const current = stems[i]!
    const currentSelf = isSelfOwned(current, payer)
    for (let j = 0; j < i; j++) {
      const prior = stems[j]!
      const priorSelf = isSelfOwned(prior, payer)
      if (
        !(currentSelf && priorSelf) &&
        (current.grant.payee === prior.grant.payee || current.grant.musician === prior.grant.musician)
      ) {
        duplicateExternal = true
        break
      }
    }
  }
  if (duplicateExternal) {
    messages.push('Choose different payees and musicians for external stems.')
  }
  const summary = pricingSummary(stems, payer)
  if (stems.length === 3 && (summary.paidCount === 0 || (!summary.overflow && summary.totalStroops <= 0n))) {
    messages.push('Include at least one external paid stem. All three stems cannot belong to the paying wallet.')
  }
  if (summary.overflow) {
    messages.push('The combined price exceeds the checkout limit.')
  }
  return messages
}

export function buildCheckoutItems(
  stems: readonly Stem[],
  flags: readonly number[],
  privateTerms: readonly unknown[],
  payer: string,
) {
  const issues = selectionWarnings(stems, payer)
  if (issues.length) {
    throw Error(issues[0]!)
  }
  return stems.map(({ grant: { networkId: _networkId, checkout: _checkout, nativeSac: _nativeSac, ...item }, grantSignature }, i) => ({
    ...item,
    grantSignature,
    grantedFlags: flags[i]!,
    price: effectivePriceStroops(stems[i]!, payer),
    terms: toHex(termsDigest(encJson(privateTerms[i]))),
  }))
}

export function blocked(stems: Stem[], mix: Arrangement) {
  return stems.flatMap(({ grant: g, title, artistName, frames }, i) => {
    const t = mix.tracks[i]!
    const needed = [
      true,
      true,
      t.inFrame !== 0 || t.outFrame !== frames,
      t.startFrame !== 0,
      t.gainQ16 !== 65536,
      t.mute || t.gainQ16 === 0,
    ]
    if (g.allowedFlags & 128) return [artistName + ' · ' + title + ' requires manual review.']
    return ['distribution', 'private source handoff', 'trim', 'offset', 'gain', 'mute']
      .filter((_, j) => needed[j] && !(g.allowedFlags & (1 << j)))
      .map((op) => artistName + ' · ' + title + ' does not allow ' + op + '.')
  })
}
