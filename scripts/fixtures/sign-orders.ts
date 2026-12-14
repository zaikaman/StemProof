// Controlled testnet demonstration only. Keep all private inputs outside fixtures.
import {createHash,randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {Networks,StrKey,Asset}=createRequire(new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const [mode='',which='',approval]=process.argv.slice(2)
assert(['prepare','sign'].includes(mode)&&['a','b','negative'].includes(which))
const dir='.local/'+which
mkdirSync(dir,{recursive:true})
const names=['drums','bass','keys','editor']
const home=process.env.LOCALAPPDATA+'/StemProof/phase2-20261215'
const read=(f:string)=>JSON.parse(readFileSync(f,'utf8'))
const write=(f:string,data:unknown)=>writeFileSync(dir+'/'+f,JSON.stringify(data,null,2),{flag:'wx'})
const pk=(role:string)=>readFileSync(home+'/'+role+'.pub','utf8').trim()
const address=(role:string)=>execFileSync(process.env.LOCALAPPDATA+'/StemProof/tools/bin/stellar.exe',
  ['keys','address','sp2-'+role,'--config-dir',home],{encoding:'utf8'}).trim()
const hash=(b:Buffer|string)=>createHash('sha256').update(b).digest()
const raw=(s:string)=>Buffer.from(s,'hex')
const u=(n:number|string,width=1)=>raw(BigInt(n).toString(16).padStart(width*2,'0'))
const h=(label:string,...b:Uint8Array[])=>hash(Buffer.concat([Buffer.from('StemProof/v1/'+label+'\0'),...b]))
const id=()=>randomBytes(32).toString('hex')
const roster=read(home+'/roster.json')
const deploy=read('fixtures/trust/deployment.json')
assert.equal(deploy.profile,'testnet-p30-20261215')
assert.equal(deploy.nativeSac,Asset.native().contractId(Networks.TESTNET))
const brief=read('fixtures/briefs/'+(which==='b'?'b':'a')+'.json')
const payer=address('payer')
const editor=pk('editor')
assert.equal(editor,roster[3].publicKey)
const previous=mode==='sign'?read(dir+'/draft.json'):null
const orderId=previous?.purchase.orderId??id()
const context=[hash(Networks.TESTNET),StrKey.decodeContract(deploy.checkout),StrKey.decodeContract(deploy.nativeSac),
  StrKey.decodeEd25519PublicKey(payer),raw(orderId)]
const privateTerms=[],digests=[],messages=[]
for(let slot=0;slot<3;slot++){
  const name=names[slot]!,musician=pk(name),payee=address(name)
  assert.equal(roster[slot].role,'musician')
  assert.equal(roster[slot].publicKey,musician)
  assert.equal(roster[slot].payout,payee)
  assert.notEqual(editor,musician)
  const wav=readFileSync('fixtures/audio/'+name+'.wav')
  assert.equal(hash(wav).toString('hex'),read('fixtures/index.json').files[slot].sha256)
  const source=h('mono48',u(720000,4),wav.subarray(44))
  const t={salt:previous?.privateTerms[slot].salt??id(),campaignId:brief.campaignId,recipientId:brief.recipientId,editor,
    useCode:1,validFrom:'1796083200',validUntil:'1893456000',flags:127,initialRecipe:null,
    agreement:'Controlled testnet demonstration. Permission to publish this synthetic '+name+
    ' fixture and its demo agreement, distribute the mix, hand off sources to the named recipient, trim, offset, change gain, mute and recut for the identified campaign.'}
  privateTerms.push(t)
  const a=Buffer.from(t.agreement)
  const terms=h('terms',raw(t.salt),raw(t.campaignId),raw(t.recipientId),raw(editor),u(1),u(t.validFrom,8),
    u(t.validUntil,8),u(t.flags,2),u(0),u(a.length,4),a)
  const price=which==='negative'&&slot===2?'1':'20000000',acceptBefore='1801440000'
  const item=h('item',u(slot),raw(musician),source,terms,StrKey.decodeEd25519PublicKey(payee),u(price,8),u(acceptBefore,8))
  digests.push(item)
  messages.push({slot,musician,source:source.toString('hex'),terms:terms.toString('hex'),payee,price,acceptBefore})
}
const order=h('order',...context,...digests)
const purchase={networkId:context[0].toString('hex'),checkout:deploy.checkout,nativeSac:deploy.nativeSac,payer,orderId,items:messages}
const draft={purchase,privateTerms,digest:order.toString('hex')}
if(mode==='prepare'){
  write('draft.json',draft)
  console.log(draft)
}else{
  assert.deepEqual(previous,draft)
  assert.equal(approval,draft.digest,'Approve exact controlled order digest')
  const sign=(i:number,b:Buffer)=>execFileSync('pwsh',['-NoProfile','-File','scripts/fixtures/demo-keys.ps1','sign',names[i]!,b.toString('hex')],{encoding:'utf8'}).trim()
  const quotes=digests.map((d,i)=>sign(i,h('quote',...context,d)))
  const items=messages.map((m,i)=>({...m,signature:sign(i,h('consent',order,u(i)))}))
  write('approved.json',{purchase:{...purchase,items},privateTerms,quotes})
  const checked=JSON.parse(execFileSync('target/debug/stemproof.exe',['order',dir+'/approved.json'],{encoding:'utf8'}))
  assert.equal(checked.digest,approval)
  console.log('Rust verified quotes and consents',approval)
}
