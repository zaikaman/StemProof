import { expect, test } from 'vitest'
import { createHash, randomBytes } from 'node:crypto'
import { Keypair } from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
import { privateLicense } from '../../packages/stellar/src/permission.ts'
import { catalog } from '../../apps/workspace-service/src/catalog.ts'
import { dashboardCatalog } from '../setup/dashboard'
import { encodePcmWav } from '../setup/audio-fixtures'

const hash = () => randomBytes(32).toString('hex')
const hex = (v: Uint8Array) => Buffer.from(v).toString('hex')

test('only the musician can issue a campaign grant and only its buyer can retrieve and use it', async () => {
  const { db, sql, storage } = await dashboardCatalog()
  const artist = Keypair.random(),
    buyer = Keypair.random(),
    other = Keypair.random()
  const app = catalog(sql, storage, 'http://localhost', ARRANGEMENT)
  const post = (path: string, body: unknown) =>
    app.request('/api/v2/' + path, { method: 'POST', body: JSON.stringify(body) })
  async function authorize(pair: Keypair, kind: string, data: object) {
    const payload = JSON.stringify({ kind, ...data })
    const resourceId = createHash('sha256').update(payload).digest('hex')
    const wallet = pair.publicKey()
    const { nonceId, challengeText } = await (await post('auth/nonce', { wallet, action: kind, resourceId, payloadDigest: resourceId })).json()
    return { wallet, nonceId, signature: hex(pair.signMessage(Buffer.from(challengeText))), payload }
  }
  async function send(pair: Keypair, kind: string, data: object) {
    return post('permissions', await authorize(pair, kind, data))
  }
  try {
    const audio = encodePcmWav(new Int16Array([10, 12, 14, 15]), 48000, 1)
    const { networkId, checkout, nativeSac } = ARRANGEMENT
    const now = Math.floor(Date.now() / 1000)
    const agreement = 'Campaign distribution and source handoff'
    const grant = {
      networkId,
      checkout,
      nativeSac,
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
    const proof = await authorize(buyer, 'license_request', { request })
    expect(
      (await post('permissions', { ...proof, payload: proof.payload.replace('Summer', 'Winter') })).status,
    ).toBe(403)
    const response = await post('permissions', proof)
    expect(response.status).toBe(201)
    const { id } = await response.json()
    expect((await post('permissions', proof)).status).toBe(403)
    expect((await send(buyer, 'license_request', { request })).status).toBe(409)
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
    const offer = { proposal, signature }
    expect(
      (
        await send(artist, 'license_reply', {
          id,
          offer: { ...offer, proposal: { ...proposal, price: '1' } },
        })
      ).status,
    ).toBe(400)
    expect(await (await send(artist, 'license_reply', { id, offer })).json()).toMatchObject({
      status: 'accepted',
    })
    expect((await send(artist, 'license_reply', { id, offer: null })).status).toBe(409)
    expect(await (await send(buyer, 'license_inbox', { offset: 0, stemId })).json()).toMatchObject([
      { signature, status: 'accepted' },
    ])
    const next = await send(buyer, 'license_request', { request: { ...request, campaignId: hash() } })
    const declined = await send(artist, 'license_reply', { id: (await next.json()).id, offer: null })
    expect(await declined.json()).toMatchObject({ status: 'declined' })
    const publicRows = await (await app.request('/api/v2/stems')).text()
    expect(publicRows).not.toContain(signature)
    expect(publicRows).not.toContain(request.label)
    expect(publicRows).toContain(grantSignature)
  } finally {
    await db.close()
  }
}, 30000)
