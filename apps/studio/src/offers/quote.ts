import { checkRecipe, singleQuoteDigest, termsDigest, verifyMusician } from '@stemproof/generated/stemproof.js'
import type { Context, Item, Policy, Terms } from '@stemproof/stellar'
import { LEGACY_TESTNET_IDENTITY, TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'
import type { KeySession } from '../keys/session'
import { bytes, contextKeys, contextOf, encode, fields, hex, now, read, slotIndex, unhex } from './wire'

export type Source = { digest: string; frames: number }
export type CommonTerms = Omit<Terms, 'salt' | 'flags' | 'agreement'>
export type RequestFile = Context & {
  schema: 'stemproof/request/1'
  slot: number
  source: string
  terms: CommonTerms
}
export type PublicItem = Omit<Item, 'signature'>
export type Quote = Context & {
  schema: 'stemproof/quote/1'
  item: PublicItem
  privateTerms: Terms
  quoteSignature: string
}
type Proposal = Pick<Terms, 'flags' | 'agreement'> & Pick<Item, 'payee' | 'price' | 'acceptBefore'>
const commonKeys = [
  'campaignId',
  'recipientId',
  'editor',
  'useCode',
  'validFrom',
  'validUntil',
  'initialRecipe',
] as const

function validateProject(terms: CommonTerms) {
  for (const id of [terms.campaignId, terms.recipientId, terms.editor]) unhex(id)
  for (const time of [terms.validFrom, terms.validUntil]) {
    if (typeof time !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(time) || BigInt(time) >= 1n << 64n)
      throw new Error('Invalid use date.')
  }
  if (terms.useCode !== 1 || BigInt(terms.validFrom) >= BigInt(terms.validUntil))
    throw new Error('Expected an advertising campaign and a nonempty use period.')
  if (terms.initialRecipe !== null) {
    const recipe = unhex(terms.initialRecipe, 57)
    if (recipe[1] !== 0) throw new Error('Expected an original arrangement.')
    checkRecipe(recipe, new Uint32Array(3).fill(1440000), new Uint32Array(3).fill(127))
  }
}

export function parseRequest(raw: string): RequestFile {
  const request = read(raw) as RequestFile
  fields(request, ['schema', ...contextKeys, 'slot', 'source', 'terms'])
  if (request.schema !== 'stemproof/request/1') throw new Error('Unsupported request version.')
  contextOf(request)
  slotIndex(request.slot)
  unhex(request.source)
  fields(request.terms, [...commonKeys])
  validateProject(request.terms)
  return request
}

export function commitment(terms: Terms) {
  const digest = hex(termsDigest(bytes(terms)))
  validateProject(terms)
  if (
    terms.flags > 255 ||
    !terms.agreement ||
    new TextEncoder().encode(terms.agreement).length > 16384 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(terms.agreement)
  )
    throw new Error('Invalid permissions or agreement. Use 1–16,384 UTF-8 bytes without control characters.')
  if (!(terms.flags & 64) && !terms.initialRecipe)
    throw new Error('Request an agreed initial arrangement before denying recuts.')
  return digest
}

// A contributor knows only their own recording length and permissions.
// Freeze repeats this check with all three independently measured lengths.
export function matchSource(item: Pick<PublicItem, 'slot' | 'source'>, terms: Terms, source: Source) {
  if (source.digest !== item.source) throw new Error('Recording fingerprint mismatch.')
  if (terms.initialRecipe) {
    const frames = new Uint32Array(3).fill(1440000)
    const flags = new Uint32Array(3).fill(127)
    frames[item.slot] = source.frames
    flags[item.slot] = terms.flags
    checkRecipe(unhex(terms.initialRecipe, 57), frames, flags)
  }
}
function quoteMessage(context: Context, item: PublicItem) {
  return singleQuoteDigest(bytes({ ...contextOf(context), item }))
}
function validateQuote(value: Quote, request: RequestFile, source: Source, time: number) {
  fields(value, ['schema', ...contextKeys, 'item', 'privateTerms', 'quoteSignature'])
  if (value.schema !== 'stemproof/quote/1') throw new Error('Expected a private v1 quote.')
  const { item, privateTerms } = value
  if (
    contextKeys.some((k) => request[k] !== value[k]) ||
    item.slot !== request.slot ||
    item.source !== request.source ||
    commonKeys.some((k) => request.terms[k] !== privateTerms[k])
  )
    throw new Error('Quote differs from the current project, slot, recording or arrangement.')
  const message = quoteMessage(value, item)
  if (commitment(privateTerms) !== item.terms) throw new Error('Agreement commitment changed.')
  if (BigInt(item.acceptBefore) <= BigInt(time)) throw new Error('Quote expired.')
  matchSource(item, privateTerms, source)
  if (!verifyMusician(unhex(item.musician), item.payee, message, unhex(value.quoteSignature, 64), true))
    throw new Error('Invalid quote signature.')
  return value
}
export async function createQuote(
  input: RequestFile,
  proposal: Proposal,
  source: Source,
  key: KeySession,
): Promise<Quote> {
  const reviewed = encode([input, proposal, source.digest, source.frames])
  const request = parseRequest(encode(input))
  if (key.role !== 'musician') throw new Error('Unlock a musician key.')
  const { agreement, flags, payee, price, acceptBefore } = proposal
  if (key.payout && request.checkout !== TESTNET_IDENTITY.checkout) throw Error('Request a new wallet-enabled offer from the producer.')
  if (key.payout && key.payout !== payee) throw Error('Wallet changed. Review the payout again.')
  const privateTerms = {
    ...request.terms,
    agreement,
    flags,
    salt: hex(crypto.getRandomValues(new Uint8Array(32))),
  }
  const item = {
    slot: request.slot,
    musician: key.publicKey,
    source: request.source,
    terms: commitment(privateTerms),
    payee,
    price,
    acceptBefore,
  }
  matchSource(item, privateTerms, source)
  const message = quoteMessage(request, item)
  if (BigInt(acceptBefore) <= BigInt(now())) throw new Error('Choose a future acceptance deadline.')
  const quoteSignature = hex(await key.sign(message, 'sign quote'))
  if (reviewed !== encode([input, proposal, source.digest, source.frames])) throw Error('Quote changed. Review again.')
  const value: Quote = { schema: 'stemproof/quote/1', ...contextOf(request), item, privateTerms, quoteSignature }
  return validateQuote(value, request, source, now())
}
export function importQuote(
  raw: string,
  request: RequestFile,
  policy: Policy,
  source: Source,
  time = now(),
): Quote {
  const quote = validateQuote(read(raw) as Quote, parseRequest(encode(request)), source, time)
  const { musician, payee } = quote.item
  const TESTNET = policy.epoch === LEGACY_TESTNET_IDENTITY.epoch ? LEGACY_TESTNET_IDENTITY : TESTNET_IDENTITY
  if (
    policy.epoch !== TESTNET.epoch ||
    policy.networkPassphrase !== TESTNET.networkPassphrase ||
    policy.protocol !== TESTNET.protocol ||
    policy.deploymentWasmHash !== TESTNET.deploymentWasmHash ||
    policy.checkout !== request.checkout ||
    policy.checkout !== TESTNET.checkout ||
    policy.nativeSac !== request.nativeSac ||
    !policy.signers.some((s) => s.role === 'editor' && s.publicKey === request.terms.editor) ||
    !policy.signers.some((s) => s.role === 'musician' && s.publicKey === musician && s.payout === payee)
  )
    throw new Error('Unrecognized editor, musician or payout. Check the independent roster.')
  return quote
}
