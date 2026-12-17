import { confirmAssignment } from '../orders/assignments'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, test } from 'vitest'
import { initSync, quoteDigest, verifySignature } from '@stemproof/generated/stemproof.js'
import type { Policy, Purchase, Terms } from '@stemproof/stellar'
import { type Quote, type RequestFile, createQuote, importQuote, parseRequest } from './quote'
import { bytes, encode, hex, unhex } from './wire'
import { freeze } from './freeze'
import { acceptConsent, makeOffer, parseOffer, signedPurchase } from './exchange'
import { signConsent } from './sign'
import { revise, type Round } from './revise'

const read = (file: string) => readFileSync(file)
const policy: Policy = JSON.parse(read('fixtures/trust/policy.json').toString())
const { purchase, privateTerms }: { purchase: Purchase; privateTerms: Terms[] } = JSON.parse(
  read('fixtures/vectors/signing.json').toString(),
)[0].manifest
const recipe = '010000000002' + '0000000000000002000000000001000000'.repeat(3)
const sources = purchase.items.map((item) => ({ digest: item.source, frames: 2 }))
const context = {
  checkout: policy.checkout,
  nativeSac: policy.nativeSac,
  payer: purchase.payer,
  networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
  orderId: purchase.orderId,
}
const { campaignId, recipientId, useCode, validFrom, validUntil } = privateTerms[0]!
const base = { campaignId, recipientId, useCode, validFrom, validUntil, editor: policy.signers[3]!.publicKey }
async function disposable() {
  const pair = (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair
  const publicKey = hex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  return {
    publicKey,
    role: 'musician' as const,
    lock() {},
    async sign(message: Uint8Array) {
      return new Uint8Array(await crypto.subtle.sign('Ed25519', pair.privateKey, new Uint8Array(message)))
    },
  }
}
const keys: Awaited<ReturnType<typeof disposable>>[] = []
beforeAll(async () => {
  initSync({ module: read('generated/stemproof_bg.wasm') })
  for (let i = 0; i < 3; i++) {
    const key = await disposable()
    keys.push(key)
    policy.signers[i]!.publicKey = key.publicKey
  }
})
function request(slot: number, initialRecipe: string | null = null): RequestFile {
  return {
    schema: 'stemproof/request/1',
    ...context,
    slot,
    source: sources[slot]!.digest,
    terms: { ...base, initialRecipe },
  }
}
function quote(slot: number, initialRecipe: string | null = null, flags = 127) {
  const data = {
    flags,
    payee: policy.signers[slot]!.payout!,
    price: '20000000',
    acceptBefore: '3000000000',
    agreement: 'Thai • เพลง\r\nOK',
  }
  return createQuote(request(slot, initialRecipe), data, sources[slot]!, keys[slot]!)
}
const all = () => Promise.all([0, 1, 2].map((i) => quote(i)))
const check = (q: Quote) => importQuote(encode(q), request(q.item.slot), policy, sources[q.item.slot]!)
test('an edit while the musician signs invalidates the response', async () => {
  const input = request(0)
  const proposal = { flags: 127, payee: policy.signers[0]!.payout!, price: '2',
    acceptBefore: '3000000000', agreement: 'Single advertisement' }
  const signing = createQuote(input, proposal, sources[0]!, keys[0]!)
  proposal.price = '3'
  await expect(signing).rejects.toThrow(/changed/)
  const round = freeze(await all(), context, request(0).terms, sources, policy)
  const offer = makeOffer(round, 0)
  const pending = signConsent(offer, sources[0]!, keys[0]!)
  offer.purchase.items[1]!.price = '1'
  await expect(pending).rejects.toThrow(/changed/)
})

test('quotes bind the private commitment, recording, payout and exact context', async () => {
  const quotes = await all()
  const q = quotes[0]!
  expect(parseRequest(encode(request(0)))).toEqual(request(0))
  expect(check(q)).toEqual(q)
  const round = freeze(quotes, context, request(0).terms, sources, policy)
  expect(
    verifySignature(
      unhex(q.item.musician),
      quoteDigest(bytes(round.purchase), 0),
      unhex(q.quoteSignature, 64),
    ),
  ).toBe(true)
  for (const change of [
    { ...q, orderId: '01'.repeat(32) },
    { ...q, item: { ...q.item, slot: 1 } },
    { ...q, item: { ...q.item, source: sources[1]!.digest } },
    { ...q, item: { ...q.item, price: '20000001' } },
    { ...q, item: { ...q.item, payee: policy.signers[1]!.payout! } },
    { ...q, privateTerms: { ...q.privateTerms, campaignId: '12'.repeat(32) } },
    { ...q, privateTerms: { ...q.privateTerms, agreement: q.privateTerms.agreement + '!' } },
    { ...q, item: { ...q.item, terms: quotes[1]!.item.terms }, privateTerms: quotes[1]!.privateTerms },
    { ...q, extra: true },
    { ...q, quoteSignature: '00'.repeat(64) },
  ])
    expect(() => check(change)).toThrow()
  for (const raw of [encode(q).replace('{', '{"schema":"stemproof/quote/1",'), ' '.repeat(131073)])
    expect(() => importQuote(raw, request(0), policy, sources[0]!)).toThrow()
})
test('only own terms travel and all three final signatures are required, in any arrival order', async () => {
  const quotes = await all()
  let round: Round = freeze(quotes, context, request(0).terms, sources, policy)
  expect(() => signedPurchase(round)).toThrow()
  for (const slot of [2, 0, 1]) {
    const offer = makeOffer(round, slot)
    expect(encode(offer)).not.toContain(quotes[(slot + 1) % 3]!.privateTerms.salt)
    expect(encode(offer)).not.toContain('signature')
    const parsed = parseOffer(encode(offer))
    const consent = await signConsent(parsed, sources[slot]!, keys[slot]!)
    expect(() =>
      acceptConsent(round, encode({ ...consent, signature: quotes[slot]!.quoteSignature })),
    ).toThrow()
    expect(() => acceptConsent(round, encode({ ...consent, slot: (slot + 1) % 3 }))).toThrow()
    expect(() =>
      acceptConsent(round, encode({ ...consent, privateTerms: { ...consent.privateTerms, agreement: 'X' } })),
    ).toThrow()
    round = acceptConsent(round, encode(consent))
    expect(acceptConsent(round, encode(consent))).toBe(round)
  }
  const signed = signedPurchase(round)
  expect(signed.items.every((item) => item.signature !== '00'.repeat(64))).toBe(true)
  expect(() => revise(round, quotes, false, true)).toThrow()
  const replacement = [await quote(0), ...quotes.slice(1)]
  expect(() => revise(round, replacement, false, false)).toThrow()
  expect(revise(round, quotes, false, false)).toBe(round)
  expect(revise(round, replacement, true, false)).toBeNull()
  const next = freeze(replacement, context, request(0).terms, sources, policy)
  expect(next.digest).not.toBe(round.digest)
  expect(() => signedPurchase(next)).toThrow()
  expect(() =>
    acceptConsent(
      next,
      encode({
        schema: 'stemproof/consent/1',
        slot: 2,
        orderDigest: round.digest,
        privateTerms: quotes[2]!.privateTerms,
        signature: signed.items[2]!.signature,
      }),
    ),
  ).toThrow()
})
test('reordered items, wrong key, recording, expired grants and stale terms refuse signing', async () => {
  const quotes = await all()
  const round = freeze(quotes, context, request(0).terms, sources, policy)
  const offer = makeOffer(round, 0)
  await expect(signConsent(offer, sources[0]!, keys[1]!)).rejects.toThrow()
  await expect(signConsent(offer, sources[1]!, keys[0]!)).rejects.toThrow()
  expect(() =>
    parseOffer(
      encode({ ...offer, purchase: { ...offer.purchase, items: [...offer.purchase.items].reverse() } }),
    ),
  ).toThrow()
  expect(() =>
    parseOffer(encode({ ...offer, privateTerms: { ...offer.privateTerms, agreement: 'X' } })),
  ).toThrow()
  expect(() => parseOffer(encode(offer), 3000000000)).toThrow()
  expect(() =>
    freeze(quotes, context, { ...base, initialRecipe: null, campaignId: '00'.repeat(32) }, sources, policy),
  ).toThrow()
  expect(() =>
    freeze([quotes[1]!, quotes[0]!, quotes[2]!], context, request(0).terms, sources, policy),
  ).toThrow()
})
test('a single restriction binds the same exact original to every quote', async () => {
  const locked = await Promise.all([quote(0, recipe, 63), quote(1, recipe), quote(2, recipe)])
  const build = (list: Quote[]) => freeze(list, context, request(0, recipe).terms, sources, policy)
  expect(makeOffer(build(locked), 1).privateTerms.initialRecipe).toBe(recipe)
  const unlocked = await quote(0, recipe)
  expect(() => build([unlocked, ...locked.slice(1)])).toThrow()
  const mixed = await quote(2)
  expect(() => build([locked[0]!, locked[1]!, mixed])).toThrow()
  await expect(quote(0, null, 63)).rejects.toThrow()
  await expect(quote(0, recipe.replace('0100', '0101'), 63)).rejects.toThrow()
  await expect(quote(0, recipe.replace('0001000000', '0001000001'), 31)).rejects.toThrow()
})

test('fixed arrangement and restored consent states display the exact reviewed inputs', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { createElement } = await import('react')
  const { Arrangement } = await import('./MusicianReview')
  const { ConsentBoard } = await import('./ConsentBoard')
  const html = renderToStaticMarkup(createElement(Arrangement, { recipe }))
  for (const value of [
    'Fixed original',
    'drums',
    'bass',
    'keys',
    'frames [0, 2)',
    'entrance 0',
    'gain 65536/65536',
    'unmuted',
  ])
    expect(html).toContain(value)
  const quotes = await all()
  let round = freeze(quotes, context, request(0).terms, sources, policy)
  const response = await signConsent(makeOffer(round, 1), sources[1]!, keys[1]!)
  round = acceptConsent(round, encode(response))
  const musicians = keys.map(({ publicKey }, slot) => {
    const person = { name: '', wallet: '', signer: publicKey }
    return { ...person, confirmation: confirmAssignment(policy, slot, person) }
  })
  const render = (confirmed = true) =>
    renderToStaticMarkup(
      createElement(ConsentBoard, {
        people: confirmed ? { producer: '', client: '', musicians } : undefined,
        context,
        terms: request(0).terms,
        sources,
        policy,
        locked: false,
        initialRound: { quotes, consents: round.consents, frozen: true },
        onReady: () => {
          throw new Error('automatic checkout')
        },
      }),
    )
  expect(render(false)).toContain('Review all three musician assignments')
  expect(render(false)).not.toContain('Download drums request')
  expect(render()).toContain('bass · Signed')
  expect(render()).toContain('keys · Awaiting consent')
  round.consents[1]!.signature = quotes[1]!.quoteSignature
  expect(render()).toContain('Saved approvals no longer match')
  expect(render()).not.toContain('bass · Signed')
})
test('mismatched profile, destination, repeated identity and malformed signed inputs fail closed', async () => {
  const quotes = await all()
  const wrong = structuredClone(policy)
  wrong.signers[0]!.payout = wrong.signers[1]!.payout!
  expect(() => importQuote(encode(quotes[0]), request(0), wrong, sources[0]!)).toThrow()
  const duplicate = structuredClone(policy)
  duplicate.signers[0]!.participantId = duplicate.signers[1]!.participantId
  expect(() => freeze(quotes, context, request(0).terms, sources, duplicate)).toThrow()
  expect(() => freeze(quotes, context, request(0).terms, sources, { ...policy, epoch: 'other' })).toThrow()
  expect(() => importQuote(encode(quotes[0]), request(0), policy, sources[0]!, 3000000000)).toThrow()
  expect(() => parseRequest(encode({ ...request(0), payer: 'M'.repeat(56) }))).toThrow()
  const round = freeze(quotes, context, request(0).terms, sources, policy)
  const offer = makeOffer(round, 0)
  const consent = await signConsent(offer, sources[0]!, keys[0]!)
  expect(() => acceptConsent(round, encode({ ...consent, extra: true }))).toThrow()
  expect(() => parseOffer(encode({ ...offer, extra: true }))).toThrow()
  expect(() => parseOffer(encode({ ...offer, purchase: round.purchase }))).toThrow()
  await expect(signConsent(offer, sources[0]!, { ...keys[0]!, role: 'editor' })).rejects.toThrow()
})
