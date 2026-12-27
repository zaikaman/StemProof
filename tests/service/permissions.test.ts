import { expect, test } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { Keypair } from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { CATALOG } from '../../packages/stellar/src/deployment.ts'
import { privateLicense } from '../../packages/stellar/src/permission.ts'
import { catalog } from '../../apps/workspace-service/src/catalog.ts'
import { dashboardCatalog } from '../setup/dashboard'
import { encodePcmWav } from '../setup/audio-fixtures'

import { newDevice, channel } from '../../packages/stellar/src/negotiation.ts'
const hash = () => randomBytes(32).toString('hex')
const hex = (v: Uint8Array) => Buffer.from(v).toString('hex')

test('only the musician can issue a campaign grant and only its buyer can retrieve and use it', async () => {
  const { db, sql, storage } = await dashboardCatalog()
  const artist = Keypair.random(),
    buyer = Keypair.random(),
    other = Keypair.random()
  const app = catalog(sql, storage, 'http://localhost', CATALOG)
  const post = (path: string, body: unknown) =>
    app.request('/api/v2/' + path, { method: 'POST', body: JSON.stringify(body) })
  async function authorize(pair: Keypair, kind: string, data: object) {
    const payload = JSON.stringify({ kind, ...data })
    const resourceId = createHash('sha256').update(payload).digest('hex')
    const wallet = pair.publicKey()
    const { nonceId, challengeText } = await (
      await post('auth/nonce', { wallet, action: kind, resourceId, payloadDigest: resourceId })
    ).json()
    return { wallet, nonceId, signature: hex(pair.signMessage(Buffer.from(challengeText))), payload }
  }
  async function send(pair: Keypair, kind: string, data: object) {
    return post('permissions', await authorize(pair, kind, data))
  }
  try {
    const audio = encodePcmWav(new Int16Array([10, 12, 14, 15]), 48000, 1)
    const { networkId, checkout, nativeSac } = CATALOG
    const now = Math.floor(Date.now() / 1000)
    const agreement = 'Campaign distribution and source handoff'
    const grant = {
      networkId,
      checkout,
      nativeSac,
      asset: nativeSac,
      musician: hex(artist.rawPublicKey()),
      payee: artist.publicKey(),
      source: JSON.parse(wasm.importRecording(audio)).digest,
      minPrice: '35000000',
      validFrom: String(now - 5),
      validUntil: String(now + 3600),
      allowedFlags: 63,
      useCode: 1,
      agreementDigest: hex(wasm.agreementDigest(agreement)),
    }
    const digest = hex(wasm.licenseGrantDigest(Buffer.from(JSON.stringify(grant))))
    const grantSignature = hex(artist.signMessage(Buffer.from('StemProof: publish stem\n' + digest)))
    const form = new FormData()
    form.set(
      'metadata',
      JSON.stringify({ title: 'Chords', artistName: 'Pianist', agreement, grant, grantSignature }),
    )
    form.set('audio', new File([new Uint8Array(audio)], 'keys.wav', { type: 'audio/wav' }))
    const uploaded = await app.request('/api/v2/stems', { method: 'POST', body: form })
    expect(uploaded.status).toBe(201)
    const { id: stemId } = await uploaded.json()
    const proposal = {
      price: '60000000',
      flags: 127,
      validFrom: grant.validFrom,
      validUntil: grant.validUntil,
      agreement,
    }
    const request = {
      stemId,
      proposal,
      salt: hash(),
      label: 'Northstar / Summer',
      campaignId: hash(),
      recipientId: hash(),
      commitment: hash(),
    }
    const makeDevice = (k: Keypair) =>
      newDevice(k.publicKey(), async (text) => hex(k.signMessage(Buffer.from(text))))
    const alice = await makeDevice(artist)
    const bob = await makeDevice(buyer)
    const keys = { buyerKey: bob.binding, artistKey: alice.binding }
    const outgoing = await channel(bob, buyer.publicKey(), artist.publicKey(), keys)
    const incoming = await channel(alice, buyer.publicKey(), artist.publicKey(), keys)
    expect((await send(artist, 'license_inbox', { offset: 0, publish: alice.binding })).status).toBe(200)
    const directory = '/api/v2/permissions/key/'
    expect(await (await app.request(directory + artist.publicKey())).json()).toEqual(alice.binding)
    expect(await (await app.request(directory + other.publicKey())).json()).toBeNull()
    expect((await send(artist, 'license_inbox', { offset: 0, publish: bob.binding })).status).toBe(400)
    await expect(channel(bob, buyer.publicKey(), buyer.publicKey(), keys)).rejects.toThrow()
    await expect(channel(bob, buyer.publicKey(), artist.publicKey(), { ...keys, artistKey: bob.binding })).rejects.toThrow()
    await expect(newDevice(artist.publicKey(), async () => bob.binding.signature)).rejects.toThrow()
    expect((await send(buyer, 'license_request', { request })).status).toBe(400)
    const sealed = await outgoing.request(request)
    for (const changed of [{ buyerKey: alice.binding }, { artistKey: bob.binding }]) {
      const bad = await send(buyer, 'license_request', { request: { ...sealed, ...changed } })
      expect(bad.status).toBe(400)
    }
    const proof = await authorize(buyer, 'license_request', { request: sealed })
    expect(
      (await post('permissions', { ...proof, payload: proof.payload.replace(sealed.campaignId, hash()) }))
        .status,
    ).toBe(403)
    const response = await post('permissions', proof)
    expect(response.status).toBe(201)
    const { id } = await response.json()
    expect((await post('permissions', proof)).status).toBe(403)
    expect((await send(buyer, 'license_request', { request: await outgoing.request(request) })).status).toBe(
      409,
    )
    expect(await incoming.read(sealed)).toEqual(request)
    await expect(incoming.read({ ...sealed, stemId: crypto.randomUUID() })).rejects.toThrow()
    await expect(
      channel(await makeDevice(other), buyer.publicKey(), artist.publicKey(), keys),
    ).rejects.toThrow()
    expect(await (await send(other, 'license_inbox', { stemId, offset: 0 })).json()).toEqual([])
    expect(await (await send(artist, 'license_inbox', { offset: 0 })).json()).toMatchObject([
      { id, status: 'pending' },
    ])
    expect((await send(other, 'license_reply', { id, offer: null })).status).toBe(403)
    const payer = buyer.publicKey()
    const permission = privateLicense(grant, request, payer, proposal)
    const signature = hex(artist.signMessage(Buffer.from('StemProof: sign permission\n' + permission.digest)))
    const verify = (changes = {}, terms = {}, account = payer) =>
      privateLicense(grant, { ...request, ...changes }, account, { ...proposal, ...terms }, signature)
    expect(verify().terms.flags).toBe(127)
    expect(() => verify({}, {}, other.publicKey())).toThrow()
    for (const change of [
      { campaignId: hash() },
      { recipientId: hash() },
      { label: 'Winter' },
      { salt: hash() },
    ])
      expect(() => verify(change)).toThrow()
    for (const change of [
      { price: '59999999' },
      { flags: 63 },
      { validUntil: String(now + 7200) },
      { agreement: 'All uses' },
    ])
      expect(() => verify({}, change)).toThrow()
    const offer = {
      proposal: await incoming.reply(id, sealed, proposal, permission.digest, false),
      signature,
    }
    expect(
      (
        await send(artist, 'license_reply', {
          id,
          offer: { ...offer, proposal: { ...proposal, price: '1' } },
        })
      ).status,
    ).toBe(400)
    const invalidSignature = hex(other.signMessage(Buffer.from('StemProof: sign permission\n' + permission.digest)))
    expect((await send(artist, 'license_reply', {
      id, offer: { ...offer, signature: invalidSignature },
    })).status).toBe(400)
    for (const change of [{ countered: true }, { digest: hash() }, { confidentialMode: true }]) {
      await expect(outgoing.readReply(id, sealed, { ...offer.proposal, ...change })).rejects.toThrow()
    }
    expect(await (await send(artist, 'license_reply', { id, offer })).json()).toMatchObject({
      status: 'accepted',
    })
    expect((await send(artist, 'license_reply', { id, offer: null })).status).toBe(409)
    expect(await (await send(buyer, 'license_inbox', { offset: 0, stemId })).json()).toMatchObject([
      { signature, status: 'accepted' },
    ])
    const [stored] = await sql`select request,response from license_requests where id=${id}`
    if (!stored) throw Error('Missing encrypted request')
    expect(await outgoing.readReply(id, sealed, stored.response)).toEqual(proposal)
    await expect(outgoing.readReply(crypto.randomUUID(), sealed, stored.response)).rejects.toThrow()
    for (const secret of [agreement, proposal.price, request.label, request.salt])
      expect(JSON.stringify(stored)).not.toContain(secret)
    const next = await send(buyer, 'license_request', {
      request: await outgoing.request({ ...request, campaignId: hash() }),
    })
    const declined = await send(artist, 'license_reply', { id: (await next.json()).id, offer: null })
    expect(await declined.json()).toMatchObject({ status: 'declined' })
    const publicRows = await (await app.request('/api/v2/stems')).text()
    expect(publicRows).not.toContain(signature)
    expect(publicRows).not.toContain(request.label)
    expect(publicRows).toContain(grantSignature)

    // Direct G-address USDC listings allow plaintext private offers and reject confidentialMode.
    const usdcAudio = encodePcmWav(new Int16Array([20, 22, 24, 25]), 48000, 1)
    const usdcContract = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    const usdcGrant = {
      ...grant,
      asset: usdcContract,
      source: JSON.parse(wasm.importRecording(usdcAudio)).digest,
    }
    const usdcDigest = hex(wasm.licenseGrantDigest(Buffer.from(JSON.stringify(usdcGrant))))
    const usdcGrantSig = hex(artist.signMessage(Buffer.from('StemProof: publish stem\n' + usdcDigest)))
    const usdcForm = new FormData()
    usdcForm.set(
      'metadata',
      JSON.stringify({ title: 'USDC Keys', artistName: 'Pianist', agreement, grant: usdcGrant, grantSignature: usdcGrantSig }),
    )
    usdcForm.set('audio', new File([new Uint8Array(usdcAudio)], 'usdc-keys.wav', { type: 'audio/wav' }))
    const usdcUploaded = await app.request('/api/v2/stems', { method: 'POST', body: usdcForm })
    expect(usdcUploaded.status).toBe(201)
    const { id: usdcStemId } = await usdcUploaded.json()
    const usdcRequest = { ...request, stemId: usdcStemId, campaignId: hash() }
    const usdcSealed = await outgoing.request(usdcRequest)
    expect((await send(buyer, 'license_request', { request: usdcSealed })).status).toBe(201)
    const usdcConfReq = { ...usdcRequest, campaignId: hash(), proposal: { ...proposal, confidentialMode: true } }
    const usdcConfSealed = await outgoing.request(usdcConfReq)
    expect((await send(buyer, 'license_request', { request: usdcConfSealed })).status).toBe(400)
    expect(() => privateLicense(usdcGrant, usdcRequest, payer, proposal)).not.toThrow()
    expect(() =>
      privateLicense(usdcGrant, usdcRequest, payer, { ...proposal, confidentialMode: true, transferId: hash() }),
    ).toThrow(/XLM/)
    expect(() =>
      privateLicense({ ...grant, payeeMuxId: '1' } as typeof grant, request, payer, proposal),
    ).toThrow(/G-address/)
  } finally {
    await db.close()
  }
}, 30000)
