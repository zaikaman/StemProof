import { checkRecipe, orderDigest } from '@stemproof/generated/stemproof.js'
import type { Context, Policy, Purchase } from '@stemproof/stellar'
import { type CommonTerms, type Quote, type Source, importQuote } from './quote'
import type { Round } from './revise'
import { bytes, contextOf, encode, hex, now, unhex } from './wire'

// The shared v1 public order encoder expects a full Item. Signatures are
// excluded from its digest and these placeholders never enter offer files.
export const unsigned = '00'.repeat(64)

export function freeze(
  input: Quote[],
  context: Context,
  terms: CommonTerms,
  sources: Source[],
  policy: Policy,
  time = now(),
): Round {
  if (sources.length !== 3 || input.length !== 3) throw new Error('Require three recordings and quotes.')
  const quotes = input.map((q, slot) =>
    importQuote(
      encode(q),
      {
        schema: 'stemproof/request/1',
        ...contextOf(context),
        terms,
        slot,
        source: sources[slot]!.digest,
      },
      policy,
      sources[slot]!,
      time,
    ),
  )
  const people = quotes.map(
    (q) => policy.signers.find((s) => s.role === 'musician' && s.publicKey === q.item.musician)!.participantId,
  )
  if (new Set(people).size !== 3) throw new Error('Require three distinct contributors.')
  const locked = quotes.some((q) => !(q.privateTerms.flags & 64))
  if (locked !== (terms.initialRecipe !== null))
    throw new Error('Renew all three quotes with the agreed arrangement, or remove it when all allow recuts.')
  if (terms.initialRecipe) {
    checkRecipe(
      unhex(terms.initialRecipe, 57),
      Uint32Array.from(sources, (s) => s.frames),
      Uint32Array.from(quotes, (q) => q.privateTerms.flags),
    )
  }
  const purchase: Purchase = {
    ...contextOf(context),
    items: quotes.map((q) => ({ ...q.item, signature: unsigned })),
  }
  const digest = hex(orderDigest(bytes(purchase)))
  return { digest, purchase, quotes, consents: [null, null, null] }
}
