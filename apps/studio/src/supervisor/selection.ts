import { channel, getLimits, pack, type Session, type Placement } from '../audio/arrange'
import { arrangementInputs } from '@stemproof/generated/stemproof.js'
import { editRights, licenseWindow, listings, preview, requiredEdits, type Listing } from '../catalog/arrangement'
import { scoreTempo, scoreKey } from '../catalog/compatibility'
import { assetSymbolFor, formatAssetAmount, parseAssetAmount, type AssetSymbol } from '../orders/money'
import { RATE } from '../timeline/units'

export const previewSeconds = 30
export const operations = ['trim', 'offset', 'gain', 'mute', 'recut', 'repeat', 'pan'] as const
export type Specs = {
  asset?: AssetSymbol | null
  seconds: number | null
  reveal: number | null
  cueInstrument: string | null
  instruments: string[]
  preferences: string[]
  minBpm: number | null
  maxBpm: number | null
  key: string | null
  maxXlm: string | null
  edits: (typeof operations)[number][]
}
export type Option = { rows: Listing[]; clips: Placement[]; price: bigint; score: number }
export const cost = (row: Listing, account?: string) =>
  row.grant.payee === account ? 0n : BigInt(row.grant.minPrice)
export function optionAsset(rows: readonly Pick<Listing, 'grant'>[]): AssetSymbol | 'MIXED' {
  const symbols = new Set(rows.map((row) => assetSymbolFor(row.grant)))
  if (symbols.size > 1) return 'MIXED'
  return symbols.values().next().value ?? 'XLM'
}
export function formatOptionPrice(
  price: bigint,
  rows: readonly Pick<Listing, 'grant'>[],
  testPrefix = false,
): string {
  const symbol = optionAsset(rows)
  if (symbol === 'MIXED') return 'Mixed currencies'
  return `${formatAssetAmount(price, symbol)} ${testPrefix ? 'test ' : ''}${symbol}`
}
export type CurrencyExcludedStem = { row: Listing; asset: AssetSymbol }
const GENERIC_SLOT_TITLES = new Set(['drum', 'drums', 'bass', 'key', 'keys', 'mix'])
const normalizePhrase = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function mentionsTitle(haystacks: readonly string[], title: string): boolean {
  if (title.length < 3 || GENERIC_SLOT_TITLES.has(title)) return false
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(title)}(?:$|[^\\p{L}\\p{N}])`, 'u')
  return haystacks.some((hay) => hay && pattern.test(hay))
}
export function currencyExcludedMentions(
  rows: readonly Listing[],
  spec: Pick<Specs, 'asset' | 'preferences'>,
  prompt = '',
  useAt?: string,
): CurrencyExcludedStem[] {
  const requestedAsset = spec.asset ?? null
  if (!requestedAsset) return []
  const haystacks = [normalizePhrase(prompt), normalizePhrase(spec.preferences.join(' '))]
  if (!haystacks.some(Boolean)) return []
  const seen = new Set<string>()
  const excluded: CurrencyExcludedStem[] = []
  for (const row of rows) {
    if (seen.has(row.id) || !available(row, useAt)) continue
    const rowAsset = assetSymbolFor(row.grant)
    if (rowAsset === requestedAsset) continue
    if (!mentionsTitle(haystacks, normalizePhrase(row.title))) continue
    seen.add(row.id)
    excluded.push({ row, asset: rowAsset })
  }
  return excluded
}
export function formatCurrencyExclusions(
  excluded: readonly CurrencyExcludedStem[],
  requestedAsset: AssetSymbol,
): string {
  if (!excluded.length) return ''
  const items = excluded
    .slice(0, 3)
    .map(({ row, asset }) => `${row.title} (${formatAssetAmount(BigInt(row.grant.minPrice), asset)} test ${asset})`)
  const suffix = excluded.length > 3 ? ` and ${excluded.length - 3} more` : ''
  const otherAssets = [...new Set(excluded.map((e) => e.asset))]
  const verb = excluded.length === 1 ? 'is' : 'are'
  return `Excluded by ${requestedAsset} filter · ${items.join(', ')}${suffix} ${verb} priced in ${otherAssets.join(' / ')}.`
}
const words = (r: Listing) => [r.title, r.genre, ...(r.tags ?? [])].join(' ').toLowerCase()
const family = (name: string) => {
  const text = name.trim().toLowerCase()
  if (/\b(drums?|kick|snare|taiko|timpani|percussion|brush|kit)\b/.test(text)) return 'drums'
  if (/\b(keys?|rhodes|piano|organ|chords?)\b/.test(text)) return 'keys'
  if (/\b(bass|sub)\b/.test(text)) return 'bass'
  return text
}
function role(r: Listing) {
  return family(r.tags?.find((t) => !t.startsWith('Pack: ')) ?? r.title)
}
function matches(r: Listing, instrument: string) {
  return (
    role(r) === family(instrument) ||
    words(r)
      .split(/[^a-z0-9]+/)
      .includes(instrument.toLowerCase())
  )
}
export function available(row: Listing, useAt?: string) {
  const { validFrom, validUntil } = licenseWindow([row])
  const at = useAt ? Number(useAt) : +validFrom
  return (
    row.active !== false &&
    !(row.grant.allowedFlags & 128) &&
    Number.isSafeInteger(row.frames) &&
    row.frames > 0 &&
    +row.grant.validFrom <= Date.now() / 1000 &&
    at >= +validFrom &&
    at < +validUntil
  )
}
function placements(row: Listing, spec: Specs, index: number) {
  const end = Math.round(spec.seconds! * RATE)
  let start = spec.cueInstrument && matches(row, spec.cueInstrument) ? Math.round((spec.reveal ?? 0) * RATE) : 0
  const clips: Placement[] = []
  while (start < end && clips.length < getLimits().clips) {
    const to = Math.min(row.frames, end - start)
    clips.push({ track: index, source: index, start, from: 0, to })
    start += to
  }
  return start === end ? clips : []
}
function allowed(row: Listing, spec: Specs, clips: Placement[], index: number) {
  const flags = spec.edits.reduce((mask, op) => mask | editRights[operations.indexOf(op)]![0], 3)
  const session: Session = { sources: [], tracks: Array.from({ length: index + 1 }, channel), clips }
  return !!clips.length && !((flags | requiredEdits(session, index, row.frames)) & ~row.grant.allowedFlags)
}

export function shortlist(
  rows: Listing[],
  spec: Specs,
  account?: string,
  useAt?: string,
  replace?: { option: Option; index: number },
  similar?: Map<string, number>,
) {
  if (spec.seconds === null) spec = { ...spec, seconds: previewSeconds }
  if (!spec.seconds || spec.seconds > 120 || spec.seconds < 1) throw Error('Set a duration from 1 to 120 seconds.')
  if (spec.reveal !== null && (spec.reveal < 0 || spec.reveal >= spec.seconds || !spec.cueInstrument))
    throw Error('Choose a reveal instrument and a time before the end.')
  if ((spec.minBpm ?? 0) > (spec.maxBpm ?? Infinity)) throw Error('Minimum tempo exceeds the maximum.')
  const requestedAsset = spec.asset ?? null
  const budget = spec.maxXlm === null ? null : parseAssetAmount(spec.maxXlm, requestedAsset ?? 'XLM')
  const candidates = rows.filter(
    (r) =>
      available(r, useAt) &&
      (!requestedAsset || assetSymbolFor(r.grant) === requestedAsset) &&
      (!spec.key || scoreKey(spec.key, r.musicalKey).distance === 0) &&
      (!(spec.minBpm || spec.maxBpm) ||
        (r.bpm && r.bpm >= (spec.minBpm ?? 0) && r.bpm <= (spec.maxBpm ?? Infinity))),
  )
  const tokens = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const preferences = new Set(tokens(spec.preferences.join(' ')))
  // A franchise reference describes the desired score, not a licensed soundtrack.
  if (preferences.has('marvel')) preferences.add('superhero')
  const ranks = new Map(candidates.map((row) => {
    const tags = new Set(tokens(words(row)))
    const matches = [...preferences].filter((word) => tags.has(word)).length
    return [row.id, 100 * (similar?.get(row.id) ?? 0) + matches * 25] as const
  }))
  const rank = (r: Listing) => ranks.get(r.id) ?? 0
  candidates.sort(
    (a, b) => rank(b) - rank(a) || Number(cost(a, account) - cost(b, account)) || a.id.localeCompare(b.id),
  )
  const roles = [
    ...new Set([...spec.instruments, ...(spec.reveal !== null ? [spec.cueInstrument!] : [])].map(family)),
  ]
  if (roles.length > 6 || roles.includes('')) throw Error('Choose up to six named instruments.')
  const minimum = Math.max(roles.length, spec.reveal ? 2 : 1)
  const target = replace?.option.rows.length ?? Math.max(3, minimum)
  const keptReplaceRow = replace
    ? replace.option.rows.find((_, idx) => idx !== replace.index)
    : undefined
  const requiredReplaceCurrency = keptReplaceRow ? assetSymbolFor(keptReplaceRow.grant) : undefined
  let pool: Option[] = [{ rows: [], price: 0n, clips: [], score: 0 }]
  const alternatives: Option[] = []

  for (let i = 0; i < target; i++) {
    let cheapest: { price: bigint; symbol: AssetSymbol } | undefined
    const next: Option[] = []
    const fixed = replace?.option.rows[i]
    const required = roles[i]
    const choices = candidates
      .filter((r) =>
        fixed
          ? replace.index === i
            ? role(r) === role(fixed) &&
              r.grant.source !== fixed.grant.source &&
              (!requiredReplaceCurrency || assetSymbolFor(r.grant) === requiredReplaceCurrency)
            : r.id === fixed.id && r.grantSignature === fixed.grantSignature
          : required
            ? matches(r, required)
            : role(r) !== 'mix',
      )
      .map((row) => ({
        row,
        clips:
          fixed && replace.index !== i
            ? replace.option.clips.filter((c) => c.source === i)
            : placements(row, spec, i),
      }))
      .filter(({ row, clips }) => allowed(row, spec, clips, i))
      .slice(0, 80)
    const seen = new Set<string>()
    for (const option of pool) {
      const optionCurrency = option.rows.length ? assetSymbolFor(option.rows[0]!.grant) : undefined
      for (const { row, clips } of choices) {
        const rowCurrency = assetSymbolFor(row.grant)
        if (optionCurrency && rowCurrency !== optionCurrency) continue
        if (option.rows.some((r) => r.grant.source === row.grant.source || role(r) === role(row))) continue
        const price = option.price + cost(row, account)
        if (budget !== null && price > budget) {
          if (cheapest === undefined || price < cheapest.price) cheapest = { price, symbol: rowCurrency }
          continue
        }
        const selected = [...option.rows, row]
        const identity = selected
          .map((r) => r.id)
          .sort()
          .join(',')
        if (seen.has(identity)) continue
        seen.add(identity)
        const timeline = [...option.clips, ...clips]
        if (
          timeline.length > getLimits().clips ||
          selected.reduce((n, r) => n + r.frames * r.channels * 2, 0) > getLimits().bytes
        )
          continue
        const fit = option.rows.reduce(
          (n, r) => n + scoreTempo(r.bpm, row.bpm).score + scoreKey(r.musicalKey, row.musicalKey).score,
          0,
        )
        next.push({ rows: selected, clips: timeline, price, score: option.score + rank(row) + fit })
      }
    }
    if (!next.length) {
      if (i >= minimum && !replace) break
      if (cheapest !== undefined)
        throw Error(
          'Over budget. The next selection needs at least ' +
            formatAssetAmount(cheapest.price, cheapest.symbol) +
            ' test ' +
            cheapest.symbol +
            '. Adjust the maximum to retry.',
        )
      throw Error(
        'No compatible ' +
          (fixed?.title ? 'replacement for ' + fixed.title : required || 'recording') +
          (requestedAsset ? ' priced in ' + requestedAsset : '') +
          ' within the tempo, key, date and signed edit limits. Check trim, offset and repeat for this duration.',
      )
    }
    pool = next.sort((a, b) => b.score - a.score || Number(a.price - b.price)).slice(0, 64)
    // Keep compatible pairs when filling a third lane would dilute the requested sound.
    if (!replace && spec.preferences.length && i + 1 >= Math.max(2, minimum) && i + 1 < target)
      alternatives.push(...pool)
  }
  if (alternatives.length && pool[0]?.rows.length === target) {
    const normalized = (o: Option) => {
      const n = o.rows.length
      const relevance = o.rows.reduce((sum, row) => sum + rank(row), 0)
      return relevance / n + (o.score - relevance) / (n * (n - 1) / 2)
    }
    pool = [...pool, ...alternatives].sort((a, b) =>
      normalized(b) - normalized(a) || b.rows.length - a.rows.length || Number(a.price - b.price))
  }
  return pool.filter((o) => o.clips.some((c) => c.start === 0)).slice(0, 3)
}

export async function recheck(rows: Listing[], useAt?: string) {
  const live = await listings()
  for (const r of rows) {
    const current = live.find((l) => l.id === r.id)
    if (!current || current.grantSignature !== r.grantSignature || !available(current, useAt))
      throw Error(r.title + ' changed or expired. Find options again.')
  }
}
export function validate(session: Session) {
  if (session.sources.length > 16) throw Error('Use at most 16 licensed recordings.')
  const { recipe, packed } = pack(session)
  const { flags, commitment } = JSON.parse(arrangementInputs(recipe, packed))
  session.sources.forEach(({ listing: r }, i) => {
    if (r && 'signedTerms' in r) {
      const terms = r.signedTerms as import('@stemproof/stellar').Terms
      if (terms.initialRecipe !== null && terms.initialRecipe !== commitment)
        throw Error(r.title + ' was approved for another arrangement. Request permission again.')
    }
    if (!r || r.grant.allowedFlags & 128 || (flags[i] | requiredEdits(session, i)) & ~r.grant.allowedFlags)
      throw Error('Check permissions for ' + (r?.title ?? 'this source') + ' in Studio.')
  })
  return { recipe, packed }
}
export async function materialize(option: Option, signal: AbortSignal, previous?: Session) {
  const sources = []
  for (const r of option.rows) {
    signal.throwIfAborted()
    sources.push(
      previous?.sources.find((s) => s.listing?.id === r.id && s.listing.grantSignature === r.grantSignature) ??
        (await preview(r, signal)),
    )
  }
  return { sources, tracks: sources.map(channel), clips: option.clips }
}
