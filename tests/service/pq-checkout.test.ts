import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import {
  CATALOG, ARRANGEMENT, ARRANGEMENT_V4_PQ, Keypair, PQ_CTX_EDITION, PQ_CTX_POP, PQ_CTX_PRIVATE_GRANT, PQ_CTX_STANDING_GRANT, StrKey, TESTNET_USDC,
  Account, assetOrderDigest, build, checkoutOperation, connectSessionWallet, formatWalletPqBindText, wrapPqSeed,
} from '@stemproof/stellar'
import { privateLicense } from '../../packages/stellar/src/permission'
import * as wasm from '@stemproof/generated/stemproof.js'
import { catalog, validateRecording } from '../../apps/workspace-service/src/catalog'
import { db } from '../../apps/studio/src/orders/db'
import { channel, importRecording, pack } from '../../apps/studio/src/audio/arrange'
import { enc, hex } from '../../apps/studio/src/catalog/api'
import { pqBindDigestHex } from '../../apps/studio/src/catalog/pqSigning'
import { prepareMixOrder, publishRecording, validateListing, type Listing } from '../../apps/studio/src/catalog/arrangement'
import { dashboardCatalog } from '../setup/dashboard'
import { encodePcmWav } from '../setup/audio-fixtures'
import { readdirSync, readFileSync } from 'node:fs'

test('normal hybrid grants survive catalog storage, checkout_v4 and offline verification', async () => {
  const local = await dashboardCatalog()
  const app = catalog(local.sql, local.storage, 'http://localhost', CATALOG)
  const wallet = await connectSessionWallet(() => {}, { autoFund: false })
  const owner = wallet.account
  const passphrase = crypto.randomUUID()
  const seed = crypto.getRandomValues(new Uint8Array(32))
  const info = JSON.parse(wasm.pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
  const { keyId } = info
  const { networkId, checkout, epoch } = CATALOG
  const pop = wasm.pqPopMessage(Buffer.from(networkId, 'hex'), StrKey.decodeContract(checkout),
    StrKey.decodeEd25519PublicKey(owner), Buffer.from(keyId, 'hex'))
  const walletBindingSig = await wallet.signMessage(formatWalletPqBindText(await pqBindDigestHex(owner, keyId)))
  const wrongContractBindingSig = await wallet.signMessage(
    formatWalletPqBindText(await pqBindDigestHex(owner, keyId, ARRANGEMENT_V4_PQ.networkId, ARRANGEMENT_V4_PQ.checkout)),
  )
  const record = {
    keyId, owner, networkId, deploymentEpoch: epoch, algorithm: 'ML-DSA-44' as const,
    publicKey: new Uint8Array(Buffer.from(info.publicKey, 'hex')),
    ...await wrapPqSeed(seed, passphrase), walletBindingSig,
    popSig: hex(wasm.pqSign(seed, pop, new TextEncoder().encode(PQ_CTX_POP))),
    registeredOnChain: false, createdAt: new Date().toISOString(),
  }
  const files = [1, 2, 3].map(n => new File([
    new Uint8Array(encodePcmWav(new Int16Array([n, 2, 3, 4]), 48000, 1)),
  ], 'take-' + n + '.wav'))
  const publish = (index: number, secret: string, id = keyId) => publishRecording(
    files[index]!, wallet, 'Session artist', '2', 'Distribution and source handoff.',
    new Date(Date.now() + 864000000).toISOString().slice(0, 10), 127, { genre: 'House' },
    { assetSymbol: index === 2 ? 'USDC' : 'XLM' }, { keyId: id, passphrase: secret },
  )
  try {
    await db.pqKeys.put(record)
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
      expect(path).toBe('/api/v3/stems')
      const metadata = String((init.body as FormData).get('metadata'))
      expect(metadata).not.toContain(passphrase)
      expect(metadata).not.toContain('wrappedPrivateKey')
      return app.request('/api/v2/stems', init)
    })
    await expect(publish(0, crypto.randomUUID())).rejects.toThrow(/Wrong passphrase/)
    await expect(publish(0, passphrase, '00'.repeat(32))).rejects.toThrow(/signing key changed/)
    await publish(0, passphrase)
    await publish(1, passphrase)
    await publish(2, passphrase)
    await db.pqKeys.delete(keyId)
    const rows = await (await app.request('/api/v2/stems?checkout=1')).json() as Listing[]
    expect(rows).toHaveLength(3)
    const sources = await Promise.all(files.map(async file => {
      const source = await importRecording(file)
      const listing = rows.find(r => r.grant.source === source.id)!
      validateListing(listing)
      expect(listing.grant.pqKeyId).toBe(keyId)
      expect(listing.pq!.walletPqBindingSig).toBe(walletBindingSig)
      expect(listing.pq!.walletPqBindingSig).not.toBe(wrongContractBindingSig)
      return { ...source, listing }
    }))
    const buyer = Keypair.random()
    const prepare = (takes: typeof sources) => {
      const session = {
        sources: takes, tracks: takes.map(() => channel()),
        clips: takes.map(({ frames }, slot) => ({ source: slot, track: slot, start: 0, from: 0, to: frames })),
      }
      return { ...prepareMixOrder(session, buyer.publicKey(), { client: 'Mira', campaign: 'Spring' }), session }
    }
    expect(() => prepare(sources)).toThrow(/Mixed currencies/)
    for (const takes of [sources.slice(0, 2), sources.slice(2)]) {
      const { order, digest, orderProfile, session, brief, recipe } = prepare(takes)
      const { purchase, privateTerms } = order
      expect(orderProfile).toBe(CATALOG)
      expect(purchase.asset).toBe(takes.length === 2 ? orderProfile.nativeSac : TESTNET_USDC.contractId)
      expect(digest).toBe(assetOrderDigest(purchase))
      expect(purchase.inlinePqKeys).toEqual(['b64:' + Buffer.from(info.publicKey, 'hex').toString('base64')])
      expect(purchase.items.every(item => item.inlinePqIndex === 0)).toBe(true)
      const body = checkoutOperation(purchase, orderProfile).body
      if (body.type !== 'invokeHostFunction' || body.value.hostFunction.type !== 'hostFunctionTypeInvokeContract')
        throw Error('Missing contract invocation')
      const call = body.value.hostFunction.invokeContract
      expect(call.functionName.toString()).toBe('checkout_v4')
      expect(call.args).toHaveLength(8)
      expect(call.args[5]?.type === 'scvVec' && call.args[5].vec).toHaveLength(1)
      const items = call.args[4]
      if (items?.type !== 'scvVec' || !items.vec) throw Error('Missing grant vector')
      for (const [index, grant] of items.vec.entries()) {
        if (grant.type !== 'scvMap' || !grant.map) throw Error('Missing grant fields')
        const field = (name: string) => grant.map?.find(({ key }) =>
          key.type === 'scvSymbol' && key.sym.toString() === name)?.val
        const signature = field('pq_sig')
        const binding = field('wallet_pq_binding_sig')
        const ref = field('inline_pq_index')
        expect(signature?.type === 'scvBytes' && hex(signature.bytes.value)).toBe(takes[index]!.listing.pq!.pqSig)
        expect(binding?.type === 'scvBytes' && hex(binding.bytes.value)).toBe(takes[index]!.listing.pq!.walletPqBindingSig)
        expect(ref?.type === 'scvU32' && ref.u32).toBe(0)
      }
      expect(body.value.auth[0]?.rootInvocation.subInvocations).toHaveLength(takes.length)
      const tx = build(purchase, new Account(buyer.publicKey(), '0'), orderProfile)
      const { packed } = pack(session)
      const wav = wasm.renderArrangement(recipe, packed)
      const edition = {
        transactionHash: hex(tx.hash()), editor: hex(buyer.rawPublicKey()),
        recipe: hex(recipe), masterDigest: JSON.parse(wasm.importRecording(wav)).digest, signature: '00'.repeat(64),
      }
      const manifest = { schema: 'stemproof/manifest/4', purchase, privateTerms, edition }
      edition.signature = hex(buyer.sign(Buffer.from(wasm.arrangementEditionDigest(enc(manifest)))))
      // No settlement claimed. Check the independent signatures with missing ledger evidence.
      const empty = new Uint8Array()
      const sidecar = () => wasm.arrangementSidecar(enc(manifest), packed, new TextEncoder().encode('{}'))
      const report = JSON.parse(wasm.review(wav, sidecar(), enc(brief), empty, empty)).report
      expect(report.findings.filter((f: { reason: string }) => f.reason === 'PQ_MATCH')).toHaveLength(takes.length)
      expect(report.overall).not.toBe('pass')
      const item = purchase.items[0]!
      for (const change of [{ pqSig: '00'.repeat(2420) }, { walletPqBindingSig: wrongContractBindingSig },
        { inlinePqIndex: 1 }, { pqSig: undefined }, { pqKeyId: undefined }]) {
        purchase.items[0] = { ...item, ...change } as typeof item
        expect(() => wasm.licenseOrderDigest(enc(purchase))).toThrow()
        expect(sidecar).toThrow()
      }
    }
    const listing = sources[0]!.listing
    const { grant, title, artistName, agreement, grantSignature, pq } = listing
    const audio = new Uint8Array(await files[0]!.arrayBuffer())
    for (const bad of [undefined, { ...pq!, pqSig: '00'.repeat(2420) }, { ...pq!, walletPqBindingSig: wrongContractBindingSig },
      { ...pq!, publicKey: '00'.repeat(1312) }]) {
      const metadata = { grant, title, artistName, agreement, grantSignature, pq: bad }
      expect(() => validateRecording(metadata, audio, CATALOG)).toThrow()
      expect(() => validateListing({ ...listing, ...metadata } as Listing)).toThrow()
    }
  } finally {
    await db.pqKeys.delete(keyId)
    await local.db.close()
  }
}, 60_000)

test('unified CATALOG mixes classic and hybrid XLM recordings, rejects older contracts, verifies hybrid private grants/editions and fits 16 distinct signers', async () => {
  const { encodePcmWav } = await import('../setup/audio-fixtures')
  const agreement = 'Licensed for the selected campaign brief and authorized client delivery. Includes private evidence backup and original source handoff for verification only. No redistribution outside the campaign window.'
  const now = Math.floor(Date.now() / 1000)
  const audioFiles = readdirSync('fixtures/audio').filter(name => name.endsWith('.wav')).slice(0, 16)
  expect(audioFiles).toHaveLength(16)

  const makeHybrid = async (wav: Uint8Array<ArrayBuffer>, name: string, withPq: boolean) => {
    const owner = Keypair.random()
    const seed = crypto.getRandomValues(new Uint8Array(32))
    const info = JSON.parse(wasm.pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
    const rec = await importRecording(new File([wav], name))
    const grant = {
      networkId: CATALOG.networkId,
      checkout: CATALOG.checkout,
      nativeSac: CATALOG.nativeSac,
      asset: CATALOG.nativeSac,
      ...(withPq && { pqKeyId: info.keyId }),
      source: rec.id,
      musician: hex(owner.rawPublicKey()),
      payee: owner.publicKey(),
      minPrice: '20000000',
      validFrom: String(now - 10),
      validUntil: String(now + 86400),
      useCode: 1 as const,
      allowedFlags: 127,
      agreementDigest: hex(wasm.agreementDigest(agreement)),
    }
    const digest = wasm.licenseGrantDigest(enc(grant))
    const bindText = formatWalletPqBindText(await pqBindDigestHex(grant.payee, info.keyId, CATALOG.networkId, CATALOG.checkout))
    const walletPqBindingSig = hex(owner.signMessage(Buffer.from(bindText)))
    const pq = withPq
      ? {
          publicKey: info.publicKey,
          walletPqBindingSig,
          pqSig: hex(wasm.pqSign(seed, digest, new TextEncoder().encode(PQ_CTX_STANDING_GRANT))),
        }
      : undefined
    const grantSignature = hex(owner.signMessage(Buffer.from('StemProof: publish stem\n' + hex(digest))))
    const listing: Listing = {
      id: crypto.randomUUID(),
      title: name,
      artistName: 'Artist',
      frames: rec.frames,
      channels: rec.channels,
      agreement,
      grant,
      grantSignature,
      ...(pq && { pq }),
    } as Listing
    validateListing(listing)
    return { ...rec, listing, owner, seed, info, walletPqBindingSig }
  }

  // 16 distinct hybrid signers fit inside the 128 KiB manifest limit and verify offline with edition.hybrid.
  const distinct = await Promise.all(
    audioFiles.map(name => makeHybrid(new Uint8Array(readFileSync('fixtures/audio/' + name)), name, true)),
  )
  const buyer = Keypair.random()
  const editorSeed = crypto.getRandomValues(new Uint8Array(32))
  const editorInfo = JSON.parse(wasm.pqKeyFromSeed(editorSeed)) as { keyId: string; publicKey: string }
  const session16 = {
    sources: distinct,
    tracks: distinct.map(() => channel()),
    clips: distinct.map(({ frames }, slot) => ({ source: slot, track: slot, start: 0, from: 0, to: frames })),
  }
  const order16 = prepareMixOrder(session16, buyer.publicKey(), { client: 'Northstar', campaign: 'Sixteen Signers' })
  expect(order16.order.purchase.inlinePqKeys).toHaveLength(16)
  expect(Buffer.byteLength(JSON.stringify(order16.order))).toBeLessThan(128 * 1024)
  const { packed: packed16 } = pack(session16)
  const wav16 = wasm.renderArrangement(order16.recipe, packed16)
  const edition16: Record<string, unknown> = {
    transactionHash: '00'.repeat(32),
    editor: hex(buyer.rawPublicKey()),
    recipe: hex(order16.recipe),
    masterDigest: JSON.parse(wasm.importRecording(wav16)).digest,
    signature: '00'.repeat(64),
  }
  const manifest16 = { schema: 'stemproof/manifest/4', purchase: order16.order.purchase, privateTerms: order16.order.privateTerms, edition: edition16 }
  const editionDigest16 = wasm.arrangementEditionDigest(enc(manifest16))
  const editorBindText = formatWalletPqBindText(await pqBindDigestHex(buyer.publicKey(), editorInfo.keyId, CATALOG.networkId, CATALOG.checkout))
  edition16.hybrid = {
    publicKey: editorInfo.publicKey,
    walletPqBindingSig: hex(buyer.signMessage(Buffer.from(editorBindText))),
    pqSig: hex(wasm.pqSign(editorSeed, editionDigest16, new TextEncoder().encode(PQ_CTX_EDITION))),
  }
  edition16.signature = hex(buyer.sign(Buffer.from(editionDigest16)))
  const sidecar16 = wasm.arrangementSidecar(enc(manifest16), packed16, new TextEncoder().encode('{}'))
  const report16 = JSON.parse(wasm.review(wav16, sidecar16, enc(order16.brief), new Uint8Array(), new Uint8Array())).report
  expect(report16.findings.filter((f: { reason: string }) => f.reason === 'PQ_MATCH')).toHaveLength(17)

  // Mixing a classic XLM recording and a hybrid XLM recording on CATALOG succeeds; older contract is rejected.
  const classic = await makeHybrid(new Uint8Array(encodePcmWav(new Int16Array([5, 6, 7, 8]), 48000, 1)), 'classic.wav', false)
  const mixedSession = {
    sources: [classic, distinct[0]!],
    tracks: [channel(), channel()],
    clips: [
      { source: 0, track: 0, start: 0, from: 0, to: classic.frames },
      { source: 1, track: 1, start: 0, from: 0, to: distinct[0]!.frames },
    ],
  }
  const mixed = prepareMixOrder(mixedSession, buyer.publicKey(), { client: 'Northstar', campaign: 'Mixed' })
  expect(mixed.orderProfile).toBe(CATALOG)
  expect(mixed.order.purchase.items).toHaveLength(2)

  const legacySession = {
    sources: [{ ...classic, listing: { ...classic.listing, grant: { ...classic.listing.grant, checkout: ARRANGEMENT.checkout } } }],
    tracks: [channel()],
    clips: [{ source: 0, track: 0, start: 0, from: 0, to: classic.frames }],
  }
  expect(() => prepareMixOrder(legacySession, buyer.publicKey(), { client: 'Northstar', campaign: 'Legacy' })).toThrow(/older license/i)

  // Hybrid private grant verifies with PQ_CTX_PRIVATE_GRANT and rejects tampering.
  const artistItem = distinct[0]!
  const req = {
    stemId: artistItem.listing.id,
    campaignId: '11'.repeat(32),
    recipientId: '22'.repeat(32),
    label: 'Northstar / Private',
    commitment: '33'.repeat(32),
    salt: '44'.repeat(32),
    proposal: {
      price: '25000000',
      flags: 127,
      validFrom: String(now - 5),
      validUntil: String(now + 3600),
      agreement,
    },
  }
  const baseOffer = {
    price: '25000000',
    flags: 127,
    validFrom: String(now - 5),
    validUntil: String(now + 3600),
    agreement,
  }
  const { digest: privateDigest } = privateLicense(artistItem.listing.grant, req, buyer.publicKey(), baseOffer, undefined, artistItem.info.keyId)
  const privateOffer = {
    ...baseOffer,
    hybrid: {
      keyId: artistItem.info.keyId,
      publicKey: artistItem.info.publicKey,
      walletPqBindingSig: artistItem.walletPqBindingSig,
      pqSig: hex(wasm.pqSign(artistItem.seed, Buffer.from(privateDigest, 'hex'), new TextEncoder().encode(PQ_CTX_PRIVATE_GRANT))),
    },
  }
  const privateSig = hex(artistItem.owner.signMessage(Buffer.from('StemProof: sign permission\n' + privateDigest)))
  const privBuilt = privateLicense(artistItem.listing.grant, req, buyer.publicKey(), privateOffer, privateSig)
  expect(privBuilt.purchase.inlinePqKeys).toEqual([artistItem.info.publicKey])
  expect(privBuilt.purchase.items[0]!.pqSig).toBe(privateOffer.hybrid.pqSig)
  expect(() =>
    privateLicense(artistItem.listing.grant, req, buyer.publicKey(), baseOffer, privateSig),
  ).toThrow(/Missing private hybrid signature/)

  // Hybrid PQ also works in confidentialMode (ERC-7984 mode 1) and rejects missing hybrid signature.
  const transferId = '55'.repeat(32)
  const confBase = { ...baseOffer, confidentialMode: true, transferId }
  const { digest: confDigest } = privateLicense(artistItem.listing.grant, req, buyer.publicKey(), confBase, undefined, artistItem.info.keyId)
  const confOffer = {
    ...confBase,
    hybrid: {
      keyId: artistItem.info.keyId,
      publicKey: artistItem.info.publicKey,
      walletPqBindingSig: artistItem.walletPqBindingSig,
      pqSig: hex(wasm.pqSign(artistItem.seed, Buffer.from(confDigest, 'hex'), new TextEncoder().encode(PQ_CTX_PRIVATE_GRANT))),
    },
  }
  const confSig = hex(artistItem.owner.signMessage(Buffer.from('StemProof: sign permission\n' + confDigest)))
  const confBuilt = privateLicense(artistItem.listing.grant, req, buyer.publicKey(), confOffer, confSig)
  expect(confBuilt.purchase.inlinePqKeys).toEqual([artistItem.info.publicKey])
  expect(confBuilt.purchase.items[0]!.pqSig).toBe(confOffer.hybrid.pqSig)
  expect(() =>
    privateLicense(artistItem.listing.grant, req, buyer.publicKey(), confBase, confSig),
  ).toThrow(/Missing private hybrid signature/)
}, 60_000)
