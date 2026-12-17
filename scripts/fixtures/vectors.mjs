// Generate a new public corpus only on explicit request. Keys live in memory.
import {createHash,generateKeyPairSync,sign,randomBytes} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
const {StrKey}=createRequire(new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const hex=b=>b.toString('hex'), id=()=>randomBytes(32)
const u=(n,width=1)=>Buffer.from(BigInt(n).toString(16).padStart(width*2,'0'),'hex')
const keys=Array.from({length:4},()=>generateKeyPairSync('ed25519'))
const pub=i=>keys[i].publicKey.export({format:'der',type:'spki'}).subarray(-32)
const signature=(i,d)=>hex(sign(null,d,keys[i].privateKey))
const wallet=(action,d)=>createHash('sha256').update('Stellar Signed Message:\nStemProof: '+action+'\n'+hex(d)).digest()
function example(fixed){
 const vectors=[]
 function H(label,...fields){
   const preimage=Buffer.concat([Buffer.from('StemProof/v2/'+label+'\0'),...fields])
   const digest=createHash('sha256').update(preimage).digest()
   vectors.push({label,preimage:hex(preimage),digest:hex(digest)})
   return digest
 }
 const context=[id(),id(),id(),pub(3),id()]
 const [network,checkout,sac,payer,orderId]=context
 const campaign=id(),recipient=id(),tx=id()
 const track=Buffer.concat([u(0,4),u(2,4),u(0,4),u(65536,4),u(0)])
 const recipe=Buffer.concat([u(1),u(0),u(2,4),track,track,track])
 const terms=[],digests=[]
 const items=[0,1,2].map(i=>{
   const salt=id(),payee=fixed?id():pub(i),price='20000000',until='18446744073709551614'
   const flags=fixed?63:127,agreement=Buffer.from('Demo '+i+' • เพลง\r\nOK')
   const digest=H('terms',salt,campaign,recipient,pub(3),u(1),u(1,8),u(until,8),u(flags,2),
     fixed?Buffer.concat([u(1),recipe]):u(0),u(agreement.length,4),agreement)
   terms.push({salt:hex(salt),campaignId:hex(campaign),recipientId:hex(recipient),editor:hex(pub(3)),useCode:1,
     validFrom:'1',validUntil:until,flags,initialRecipe:fixed?hex(recipe):null,agreement:agreement.toString()})
   const source=H('mono48',u(2,4),Buffer.from([i,0,255,255]))
   const agreementDigest=createHash('sha256').update(agreement).digest()
   const grant=H('standing_grant',network,checkout,sac,u(i),pub(i),payee,source,u(price,8),u(127,2),u(1),u(1,8),u(until,8),agreementDigest)
   digests.push(H('item',u(i),grant,digest,u(price,8),u(flags,2)))
   return {slot:i,musician:hex(pub(i)),source:hex(source),terms:hex(digest),payee:StrKey.encodeEd25519PublicKey(payee),price,
     minPrice:price,allowedFlags:127,grantedFlags:flags,useCode:1,validFrom:'1',validUntil:until,agreementDigest:hex(agreementDigest),
     grantSignature:signature(i,fixed?grant:wallet('publish stem',grant))}
 })
 const order=H('order',...context,...digests)
 const master=H('stereo48',u(2,4),Buffer.from('03000300fdfffdff','hex'))
 const edition=H('edition',order,tx,pub(3),recipe,master)
 return {vectors,manifest:{schema:'stemproof/manifest/2',purchase:{networkId:hex(network),checkout:StrKey.encodeContract(checkout),
   nativeSac:StrKey.encodeContract(sac),payer:StrKey.encodeEd25519PublicKey(payer),orderId:hex(orderId),items},
   privateTerms:terms,edition:{transactionHash:hex(tx),editor:hex(pub(3)),recipe:hex(recipe),masterDigest:hex(master),signature:signature(3,wallet('sign edition',edition))}}}
}
writeFileSync('fixtures/vectors/signing.json',JSON.stringify([example(false),example(true)],null,2)+'\n')
