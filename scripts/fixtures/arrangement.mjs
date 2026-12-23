// Explicit operator rehearsal. Generates fresh demo signing keys in memory.
// The fee payer is an existing OS-secured Testnet identity. Never export a seed.
import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import * as wasm from '../../generated/stemproof.js'
import { ARRANGEMENT as net } from '../../packages/stellar/src/deployment.ts'
import { simulate, broadcast, checkFunding } from '../../packages/stellar/src/simulate.ts'
import { inspect } from '../../packages/stellar/src/inspect.ts'
import { lookup, paymentSummary } from '../../packages/stellar/src/lookup.ts'
const { Keypair, Networks, Transaction } = createRequire(new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const [action,alias,run] = process.argv.slice(2)
assert(['simulate','checkout','status','package'].includes(action))
assert(/^[a-zA-Z0-9-]+$/.test(alias ?? '') && /^[a-zA-Z0-9-]+$/.test(run ?? ''))
assert.equal(net.networkPassphrase,Networks.TESTNET)
const dir='.local/'+net.epoch+'/'+run+'/'
const write=(name,data)=>writeFileSync(dir+name,data,{flag:'wx',flush:true})
const read=name=>readFileSync(dir+name)
const enc=o=>Buffer.from(JSON.stringify(o))
const hex=b=>Buffer.from(b).toString('hex')
const hash=b=>createHash('sha256').update(b).digest()
const random=()=>hex(randomBytes(32))
const validators=readFileSync('fixtures/trust/validators.toml')
const cli=process.env.LOCALAPPDATA+'/StemProof/tools/bin/stellar.exe'
const stellar=(args,input)=>execFileSync(cli,args,{input,encoding:'utf8'}).trim()
wasm.initSync({module:readFileSync('generated/stemproof_bg.wasm')})
if(action==='status'||action==='package'){
  const {purchase,edition}=JSON.parse(read('manifest.json'))
  const order={purchase,profile:net.epoch}
  const digest=hex(wasm.licenseOrderDigest(enc(purchase)))
  const result=await lookup(order,edition.transactionHash,digest)
  assert.equal(result?.stage,'confirmed')
  const summary=paymentSummary(order,result,digest)
  console.log({ledger:result.ledger,tx:result.txHash,summary})
  if(!existsSync(dir+'attempt.json'))write('attempt.json',enc(result))
  if(action==='package'){
    const backup=wasm.arrangementSidecar(read('manifest.json'),read('sources.bin'),read('proof.json'))
    const ledger=wasm.verifyArrangement(read('master.wav'),backup,read('brief.json'),read('policy.json'),validators)
    assert.equal(ledger,result.ledger)
    if(!existsSync(dir+'master.stpf'))write('master.stpf',backup)
    console.log('Offline verification passed at ledger',ledger)
  }
} else {
  assert(!existsSync(dir+'manifest.json'),'Existing rehearsal. Use status to reconcile.')
  const payer=stellar(['keys','address',alias])
  const artists=Array.from({length:3},()=>Keypair.random())
  const editorKey=Keypair.random()
  const editor=hex(editorKey.rawPublicKey())
  const now=Math.floor(Date.now()/1000)
  const validFrom=String(now-300),validUntil=String(now+90*86400)
  const {networkId,checkout,nativeSac}=net
  const common={networkId,checkout,nativeSac}
  const brief={schema:'stemproof/brief/1',campaignId:random(),recipientId:random(),label:'Multitrack rehearsal',useCode:1,useAt:String(now+86400)}
  const policy={...JSON.parse(readFileSync('fixtures/trust/policy.json')),policyId:hex(hash(enc(net))),issuedAt:String(now),
    epoch:net.epoch,firstLedger:net.firstLedger,lastLedger:net.firstLedger+1500,checkout,deploymentWasmHash:net.deploymentWasmHash,
    signers:[{participantId:editor,publicKey:editor,role:'editor',displayLabel:'Controlled rehearsal editor'}]}
  wasm.validatePolicy(enc(policy),validators)
  const names=['drums','bass','keys','mix','dusty-break','glass-pad','golden-chords','half-time-halls','peak-hour','rainy-window','roundhouse','slow-tide']
  const sources=Array.from({length:16},(_,i)=>{
    const name=names[i%names.length]
    const wav=readFileSync('fixtures/audio/'+name+'.wav')
    const {channels,frames,offset}=JSON.parse(wasm.importRecording(wav))
    const length=i>=names.length?frames/2:frames
    const pcm=wav.subarray(offset,offset+length*2*channels)
    const head=Buffer.alloc(5)
    head[0]=channels
    head.writeUInt32LE(pcm.length,1)
    return {name,length,bytes:Buffer.concat([head,pcm])}
  })
  for(const n of action==='simulate'?[1,2,4,8,16]:[4]){
    const selected=sources.slice(0,n)
    const packed=Buffer.concat([Buffer.from([n]),...selected.map(s=>s.bytes)])
    const frames=Math.max(...selected.map(s=>s.length))
    const recipe=Buffer.alloc(10+n*7+(n+1)*14)
    recipe[0]=2
    recipe.writeUInt32BE(frames,2)
    recipe[6]=recipe[7]=n
    recipe.writeUInt16BE(n+1,8)
    for(let i=0;i<n;i++){
      recipe.writeUInt32BE(Math.floor(65536/n),10+7*i)
      recipe.writeInt16BE(i%2===0?-3000:3000,14+7*i)
    }
    for(let i=0;i<=n;i++){
      const j=i%n,offset=10+7*n+14*i
      recipe[offset]=recipe[offset+1]=j
      const length=j===0?Math.floor(selected[j].length/2):selected[j].length
      recipe.writeUInt32BE(length,offset+6)
      if(i===n)recipe.writeUInt32BE(length,offset+10)
    }
    const {digests,flags}=JSON.parse(wasm.arrangementInputs(recipe,packed))
    const listings=selected.map(({name},i)=>{
      const artist=artists[i%3]
      const agreement='Controlled StemProof Testnet rehearsal of '+name+'. Allows stereo balance, reuse, gain, edits and private handoff for this synthetic demonstration.'
      const grant={...common,musician:hex(artist.rawPublicKey()),payee:artist.publicKey(),source:digests[i],minPrice:'20000000',allowedFlags:895,useCode:1,validFrom,validUntil,agreementDigest:hex(wasm.agreementDigest(agreement))}
      const grantSignature=hex(artist.signMessage(Buffer.from('StemProof: publish stem\n'+hex(wasm.licenseGrantDigest(enc(grant))))))
      return {grant,grantSignature,agreement,artistName:'Controlled session '+(i%3+1),title:name}
    })
    const privateTerms=listings.map(({agreement},i)=>({salt:random(),campaignId:brief.campaignId,recipientId:brief.recipientId,editor,useCode:1,validFrom,validUntil,flags:flags[i]|67,initialRecipe:null,agreement}))
    const purchase={...common,payer,orderId:random(),items:listings.map(({grant:{networkId: _networkId,checkout: _checkout,nativeSac: _nativeSac,...g},grantSignature},slot)=>({
      ...g,slot,grantSignature,price:g.minPrice,grantedFlags:privateTerms[slot].flags,terms:hex(wasm.licenseTermsDigest(enc(privateTerms[slot])))
    }))}
    const digest=hex(wasm.licenseOrderDigest(enc(purchase)))
    const candidate=await simulate(purchase,digest,net)
    const tx=new Transaction(candidate.envelopeXdr,net.networkPassphrase)
    console.log({n,instructions:tx.toEnvelope().value.tx.ext.value.resources.instructions,bytes:Buffer.from(candidate.envelopeXdr,'base64').length+72,fee:candidate.feeStroops})
    if(action==='simulate')continue
    const wav=wasm.renderArrangement(recipe,packed)
    const edition={transactionHash:candidate.txHash,editor,recipe:hex(recipe),masterDigest:JSON.parse(wasm.importRecording(wav)).digest,signature:'00'.repeat(64)}
    const manifest={schema:'stemproof/manifest/3',purchase,privateTerms,edition}
    edition.signature=hex(editorKey.signMessage(Buffer.from('StemProof: sign edition\n'+hex(wasm.arrangementEditionDigest(enc(manifest))))))
    const signed=stellar(['tx','sign','--sign-with-key',alias,'--network-passphrase',net.networkPassphrase,'--rpc-url',net.rpcUrl,'--no-cache'],candidate.envelopeXdr)
    const checked=inspect(purchase,signed,net,true,candidate)
    assert.equal(checked.txHash,edition.transactionHash)
    await checkFunding(purchase,candidate,net)
    mkdirSync(dir,{recursive:true})
    for(const [key,value] of Object.entries({manifest,brief,policy,listings}))write(key+'.json',enc(value))
    write('master.wav',wav)
    write('sources.bin',packed)
    write('recipe.bin',recipe)
    write('submission.txt',checked.txHash)
    console.log(checked.txHash)
    await broadcast(net,signed)
  }
}
