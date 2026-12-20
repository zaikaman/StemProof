import { Dexie, type Table } from 'dexie'
import { StrKey, checkFunding, inspect, lookup, marker, simulate, broadcast,
  type PayoutWallet, type SignedOrder, type StandingGrantInput } from '@stemproof/stellar'
import { arrangementInputs, licenseGrantDigest, licenseTermsDigest, licenseOrderDigest, renderArrangement,
  importRecording as inspectRecording, agreementDigest, verifyLicenseGrant, arrangementEditionDigest,
  arrangementSidecar, verifyArrangement } from '@stemproof/generated/stemproof.js'
import { ARRANGEMENT as net } from '../../../../packages/stellar/src/deployment'
import { importRecording, pack, type Session } from '../audio/arrange'
import { authorize, enc, hex, request, trust } from './api'
import { resolveCheckoutBrief, type Brief } from './brief'
import { randomId } from '../orders/project'
import { unhex } from '../keys/keyfile'
import { ReceiptClient, ReceiptError } from '../receipts/client'
import { parseXlm } from '../orders/money'

const api = '/api/v3/'
const { networkId, checkout, nativeSac, epoch: profile } = net
const context = { networkId, checkout, nativeSac }
export const editRights = [
  [4,'Trim'], [8,'Offset'], [16,'Gain'], [32,'Mute'], [64,'Recut'], [256,'Repeat or layer'], [512,'Pan'],
] as const
export type Listing = {
  id: string
  title: string
  artistName: string
  channels: number
  frames: number
  grant: Omit<StandingGrantInput,'slot'>
  grantSignature: string
  agreement: string
}
export type Saved = {
  account: string
  txHash: string
  digest: string
  order: SignedOrder
  ids: string[]
  recipe: Uint8Array
  brief: Brief
  setup: Awaited<ReturnType<typeof trust>>
  expires: number
  state: 'pending'|'settled'|'failed'
  created: number
  proof?: Uint8Array
}
class MixOrders extends Dexie {
  orders!: Table<Saved,string>
  constructor() {
    super('stemproof-arrangement')
    this.version(1).stores({orders:'txHash,account'})
  }
}
const db = new MixOrders()
export const history = (account:string) => db.orders.where('account').equals(account).reverse().sortBy('created')

export async function listings(): Promise<Listing[]> {
  const rows: Listing[] = await request('stems?checkout=1',undefined,'GET',api)
  for (const row of rows) {
    const g = row.grant
    if (g.networkId !== networkId || g.checkout !== checkout || g.nativeSac !== nativeSac ||
        !/^[0-9a-f-]{36}$/.test(row.id) || hex(agreementDigest(row.agreement)) !== g.agreementDigest ||
        !verifyLicenseGrant(enc(g),unhex(row.grantSignature))) throw Error('Could not verify this catalog.')
  }
  return rows
}
const assetUrl = (id: string, suffix: string) => api+'stems/'+encodeURIComponent(id)+'/'+suffix
export const previewUrl = (row: Listing) => assetUrl(row.id, 'preview')
async function load(id: string, suffix: string, title: string) {
  const r = await fetch(assetUrl(id, suffix),{credentials:'omit',redirect:'error',cache:'no-store'})
  if (!r.ok || Number(r.headers.get('Content-Length')) > 24*1024*1024) throw Error('Recording unavailable.')
  return importRecording(new File([await r.blob()],title))
}
export async function preview(listing: Listing) {
  const source = await load(listing.id,'preview',listing.title)
  if (source.frames !== listing.frames || source.channels !== listing.channels) throw Error('Preview format changed.')
  return {...source, listing}
}

export async function publishRecording(file:File, wallet:PayoutWallet, artistName:string, price:string,
  agreement:string, until:string, allowedFlags:number) {
  const {id:source} = await importRecording(file)
  const minPrice = parseXlm(price)
  const now=Math.floor(Date.now()/1000)
  const end=Date.parse(until+'T00:00:00Z')/1000
  if (!minPrice || !Number.isSafeInteger(end) || end<=now || !artistName.trim() || !agreement.trim() ||
      agreement.length>16384 || new TextEncoder().encode(agreement).length>16384)
    throw Error('Enter an artist, positive price, future end date and agreement.')
  const grant={...context,source,musician:hex(StrKey.decodeEd25519PublicKey(wallet.account)),payee:wallet.account,
    minPrice:String(minPrice),validFrom:String(now-15),validUntil:String(end),useCode:1,allowedFlags,agreementDigest:hex(agreementDigest(agreement))}
  const grantSignature=await wallet.signApproval('publish stem',hex(licenseGrantDigest(enc(grant))))
  if (!verifyLicenseGrant(enc(grant),unhex(grantSignature))) throw Error('Invalid recording signature.')
  const form=new FormData()
  form.set('metadata',JSON.stringify({title:file.name.replace(/\.wav$/i,''),artistName,grant,grantSignature,agreement}))
  form.set('audio',file)
  await request('stems',form,'POST',api)
}

export function licenseWindow(stems: Listing[]) {
  const validFrom = String(Math.max(Math.floor(Date.now()/1000), ...stems.map(s => +s.grant.validFrom)))
  const validUntil = String(Math.min(...stems.map(s => +s.grant.validUntil)))
  return { validFrom, validUntil }
}

export async function purchaseMix(session: Session, wallet: PayoutWallet, client:string, campaign:string, imported?: Brief) {
  if (!session.sources.length || session.sources.length>16) throw Error('Choose 1 to 16 licensed recordings.')
  const stems=session.sources.map(s=>{
    if (!s.listing) throw Error('Choose published recordings for checkout.')
    return s.listing
  })
  const account=wallet.account
  const editor=hex(StrKey.decodeEd25519PublicKey(account))
  const {recipe,packed}=pack(session)
  const {flags,commitment}=JSON.parse(arrangementInputs(recipe,packed))
  const {validFrom,validUntil}=licenseWindow(stems)
  const brief=resolveCheckoutBrief({client,campaign,validFrom,validUntil,imported})
  const locked=stems.some(s=>!(s.grant.allowedFlags&64))
  const privateTerms=stems.map(({grant:g,agreement,title},i)=>{
    const required=flags[i]|3
    const missing = required & ~g.allowedFlags
    if ((missing & 3) || (g.allowedFlags & 128)) throw Error(title+' needs approval before you can license this mix.')
    if (missing) {
      const edits = editRights.filter(([bit]) => bit & missing).map(([,label]) => label)
      throw Error(title+' does not allow these edits ('+edits.join(', ')+'). Undo them or choose another recording.')
    }
    return {salt:randomId(),campaignId:brief.campaignId,recipientId:brief.recipientId,editor,useCode:1,
      validFrom,validUntil,flags:g.allowedFlags,initialRecipe:locked?commitment:null,agreement}
  })
  const items=stems.map(({grant:{networkId,checkout,nativeSac,...g},grantSignature},slot)=>({
    ...g,slot,grantSignature,price:g.payee===account?'0':g.minPrice,grantedFlags:g.allowedFlags,terms:hex(licenseTermsDigest(enc(privateTerms[slot])))
  }))
  const purchase={...context,payer:account,orderId:randomId(),items}
  const order={purchase,privateTerms,profile}
  if (enc(order).length+2*recipe.length+1024>128*1024) throw Error('The combined agreements exceed the private manifest limit.')
  const digest=hex(licenseOrderDigest(enc(purchase)))
  const setup=await trust(net,api)
  const candidate=await simulate(purchase,digest,net)
  const signed=await wallet.sign(candidate.envelopeXdr,{purchase,candidate})
  const {txHash}=inspect(purchase,signed,net,true,candidate)
  const {ledger}=await checkFunding(purchase,candidate,net)
  if (ledger+2>JSON.parse(new TextDecoder().decode(setup.policy)).lastLedger) throw Error('Refresh the trust policy before checkout.')
  const current=await listings()
  if(stems.some(s=>!current.some(x=>x.id===s.id && x.grantSignature===s.grantSignature))) throw Error('A listing changed. Refresh the catalog.')
  const saved: Saved={account,txHash,digest,order,ids:stems.map(s=>s.id),recipe,brief,setup,
    expires:Number(candidate.maxTime),state:'pending',created:Date.now()}
  await db.transaction('rw',db.orders,async()=>{
    if ((await history(account)).some(s=>s.state==='pending')) throw Error('Resolve the pending checkout before paying again.')
    await db.orders.add(saved)
  })
  try {await broadcast(net,signed)} catch { /* Only reconcile by hash after this point. */ }
  return saved
}

export async function collect(saved:Saved,wallet:PayoutWallet,progress:(s:string)=>void) {
  const {order,txHash,digest,ids,setup,brief,recipe}=saved
  const {purchase,privateTerms}=order
  if (wallet.account!==purchase.payer || hex(licenseOrderDigest(enc(purchase)))!==digest) throw Error('Check the paying wallet and order.')
  if (saved.state==='failed') throw Error('This checkout failed.')
  if (saved.state==='pending') {
    const attempt=await lookup(order,txHash,digest)
    if (!attempt) {
      if (Date.now()/1000>saved.expires) {
        const result=await marker(order,digest)
        if(result.state==='absent' && result.closeTime>=saved.expires) {
          await db.orders.update(txHash,{state:'failed'})
          throw Error('Checkout expired without payment.')
        }
      }
      throw Error('Waiting for confirmation. Check this transaction again before paying.')
    }
    if(attempt.stage!=='confirmed'){
      await db.orders.update(txHash,{state:'failed'})
      throw Error('Transaction failed.')
    }
    await request('orders',enc({purchase,txHash,stemIds:ids}),'POST',api)
    await db.orders.update(txHash,{state:'settled'})
  }
  const collector=new ReceiptClient(location.origin)
  let proof=saved.proof
  if(!proof){
    const job=await collector.status(profile,txHash).catch(error=>{
      if(error instanceof ReceiptError && error.status===404)return collector.register(profile,txHash)
      throw error
    })
    if(job.state!=='available') throw Error(job.state==='blocked'?'Receipt blocked. Keep the transaction hash for recovery.':'Payment confirmed. The ledger archive is pending. Reopen this order in a few minutes.')
    proof=await collector.bundle(profile,txHash)
  }
  progress('Approve access to each purchased recording.')
  const sources=[]
  for (const [i,id] of ids.entries()){
    const auth=await authorize(wallet,'download_original',id)
    const query=new URLSearchParams({mode:'buyer',payer:wallet.account,orderId:purchase.orderId,...auth})
    const source=await load(id,'original?'+query,id)
    if(source.id!==purchase.items[i]?.source) throw Error('The delivered recording does not match the license.')
    sources.push(source)
  }
  const {packed}=pack({sources,tracks:[],clips:[]})
  const wav=renderArrangement(recipe,packed)
  const edition={transactionHash:txHash,editor:privateTerms[0]!.editor,recipe:hex(recipe),masterDigest:JSON.parse(inspectRecording(wav)).digest,signature:'00'.repeat(64)}
  const manifest={schema:'stemproof/manifest/3',purchase,privateTerms,edition}
  progress('Sign the lossless edition to bind this arrangement to the receipt.')
  edition.signature=await wallet.signApproval('sign edition',hex(arrangementEditionDigest(enc(manifest))))
  const backup=arrangementSidecar(enc(manifest),packed,proof)
  const ledger=verifyArrangement(wav,backup,enc(brief),setup.policy,setup.validators)
  await db.orders.update(txHash,{proof})
  return {wav,backup,brief:enc(brief),...setup,ledger}
}
