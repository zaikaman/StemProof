import { expect, test } from 'vitest'
import { randomBytes } from 'node:crypto'
import { Keypair, StrKey, checkoutOperation, type Purchase } from '@stemproof/stellar'
import * as wasm from '@stemproof/generated/stemproof.js'
import { TESTNET, CATALOG } from '../../packages/stellar/src/deployment.ts'
import { catalog, validateRecording } from '../../apps/workspace-service/src/catalog.ts'
import { dashboardCatalog } from '../setup/dashboard'
import { encodePcmWav } from '../setup/audio-fixtures'

const encode = (v: unknown) => Buffer.from(JSON.stringify(v))
const hex = (v: Uint8Array) => Buffer.from(v).toString('hex')

test('stereo listing and repeated musician keep originals private and grants independent of order', async () => {
  const {db,sql,storage} = await dashboardCatalog()
  try {
    const {checkout} = CATALOG
    const deployment = CATALOG
    const app = catalog(sql,storage,'http://localhost',deployment)
    const signer = Keypair.random()
    const payer = Keypair.random()
    const agreement = 'Allow edits and repeat placements in one client delivery.'
    const now = Math.floor(Date.now()/1000)
    const common = {networkId:TESTNET.networkId,checkout,nativeSac:TESTNET.nativeSac}
    const order: Purchase = {...common, asset: TESTNET.nativeSac, payer:payer.publicKey(),orderId:hex(randomBytes(32)),items:[]}
    for (let slot=0;slot<4;slot++) {
      const audio = encodePcmWav(new Int16Array([100+slot,-110,1000,-2000]),48000,2)
      const grant = {...common, asset: TESTNET.nativeSac, musician:hex(StrKey.decodeEd25519PublicKey(signer.publicKey())),payee:signer.publicKey(),
        source:JSON.parse(wasm.importRecording(audio)).digest,minPrice:'20000000',allowedFlags:895,useCode:1,
        validFrom:String(now-60),validUntil:String(now+3600),agreementDigest:hex(wasm.agreementDigest(agreement))}
      const digest = hex(wasm.licenseGrantDigest(encode(grant)))
      const grantSignature = hex(signer.signMessage(Buffer.from('StemProof: publish stem\n'+digest)))
      const metadata = {grant,agreement,grantSignature,title:'Stereo '+slot,artistName:'Session artist'}
      expect(() => validateRecording({...metadata,grant:{...grant,slot}},audio,deployment)).toThrow()
      const form = new FormData()
      form.set('metadata',JSON.stringify(metadata))
      form.set('audio',new File([new Uint8Array(audio)],'recording.wav',{type:'audio/wav'}))
      const res = await app.request('/api/v2/stems',{method:'POST',body:form})
      expect(res.status).toBe(201)
      const {id} = await res.json()
      const preview = await app.request('/api/v2/stems/'+id+'/preview')
      const bytes = new Uint8Array(await preview.arrayBuffer())
      expect(JSON.parse(wasm.importRecording(bytes)).channels).toBe(2)
      expect(bytes).not.toEqual(audio)
      expect((await app.request('/api/v2/stems/'+id+'/original', { method: 'POST', body: '{}' })).status).toBe(403)
      const {networkId:_,checkout:__,nativeSac:___,asset:____,...fields}=grant
      order.items.push({...fields,slot,grantSignature,price:grant.minPrice,grantedFlags:895,terms:hex(randomBytes(32))})
    }
    const listings = await (await app.request('/api/v2/stems?flags=256')).json()
    expect(listings).toHaveLength(4)
    expect(listings[0].channels).toBe(2)
    expect(listings[0].grant).not.toHaveProperty('slot')
    const before=hex(wasm.licenseOrderDigest(encode(order)))
    expect(checkoutOperation(order,deployment).toXDR().length).toBeGreaterThan(0)
    order.items.reverse().forEach((item,slot)=>{order.items[slot]={...item,slot}})
    expect(hex(wasm.licenseOrderDigest(encode(order)))).not.toBe(before)
    order.items[0]={...order.items[0]!,source:order.items[1]!.source}
    expect(()=>wasm.licenseOrderDigest(encode(order))).toThrow()
    expect(()=>checkoutOperation(order,deployment)).toThrow()
  } finally { await db.close() }
},30000)
