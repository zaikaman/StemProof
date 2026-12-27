import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import {
  ARRANGEMENT_ASSETS, ARRANGEMENT_V4_PQ, Keypair, PQ_CTX_POP, StrKey, TESTNET_USDC,
  Account, assetOrderDigest, build, checkoutOperation, connectSessionWallet, formatWalletPqBindText, wrapPqSeed,
} from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { catalog, validateRecording } from '../../apps/workspace-service/src/catalog'
import { db } from '../../apps/studio/src/orders/db'
import { channel, importRecording, pack } from '../../apps/studio/src/audio/arrange'
import { enc, hex } from '../../apps/studio/src/catalog/api'
import { pqBindDigestHex } from '../../apps/studio/src/catalog/pqSigning'
import { prepareMixOrder, publishRecording, validateListing, type Listing } from '../../apps/studio/src/catalog/arrangement'
import { dashboardCatalog } from '../setup/dashboard'
import { encodePcmWav } from '../setup/audio-fixtures'

test('normal hybrid grants survive catalog storage, checkout_v4 and offline verification', async () => {
  const local = await dashboardCatalog()
  const app = catalog(local.sql, local.storage, 'http://localhost', ARRANGEMENT_ASSETS)
  const wallet = await connectSessionWallet(() => {}, { autoFund: false })
  const owner = wallet.account
  const passphrase = crypto.randomUUID()
  const seed = crypto.getRandomValues(new Uint8Array(32))
  const info = JSON.parse(wasm.pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
  const { keyId } = info
  const { networkId, checkout, epoch } = ARRANGEMENT_V4_PQ
  const pop = wasm.pqPopMessage(Buffer.from(networkId, 'hex'), StrKey.decodeContract(checkout),
    StrKey.decodeEd25519PublicKey(owner), Buffer.from(keyId, 'hex'))
  const walletBindingSig = await wallet.signMessage(formatWalletPqBindText(await pqBindDigestHex(owner, keyId)))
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
      expect(path).toBe('/api/v4/assets/stems')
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
      expect(listing.pq!.walletPqBindingSig).not.toBe(walletBindingSig)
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
      expect(orderProfile).toBe(ARRANGEMENT_ASSETS)
      expect(purchase.asset).toBe(takes.length === 2 ? orderProfile.nativeSac : TESTNET_USDC.contractId)
      expect(digest).toBe(assetOrderDigest(purchase))
      expect(purchase.inlinePqKeys).toEqual([info.publicKey])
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
      for (const change of [{ pqSig: '00'.repeat(2420) }, { walletPqBindingSig: walletBindingSig },
        { inlinePqIndex: 1 }, { pqSig: undefined }, { pqKeyId: undefined }]) {
        purchase.items[0] = { ...item, ...change } as typeof item
        expect(() => wasm.licenseOrderDigest(enc(purchase))).toThrow()
        expect(sidecar).toThrow()
      }
    }
    const listing = sources[0]!.listing
    const { grant, title, artistName, agreement, grantSignature, pq } = listing
    const audio = new Uint8Array(await files[0]!.arrayBuffer())
    for (const bad of [undefined, { ...pq!, pqSig: '00'.repeat(2420) }, { ...pq!, walletPqBindingSig: walletBindingSig },
      { ...pq!, publicKey: '00'.repeat(1312) }]) {
      const metadata = { grant, title, artistName, agreement, grantSignature, pq: bad }
      expect(() => validateRecording(metadata, audio, ARRANGEMENT_ASSETS)).toThrow()
      expect(() => validateListing({ ...listing, ...metadata } as Listing)).toThrow()
    }
  } finally {
    await db.pqKeys.delete(keyId)
    await local.db.close()
  }
}, 60_000)
