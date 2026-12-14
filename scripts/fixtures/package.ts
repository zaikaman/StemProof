import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const [slot='',approval]=process.argv.slice(2)
assert(['a','b'].includes(slot))
const dir='.local/'+slot,receipt='fixtures/receipts/'+slot
const load=(s:string)=>JSON.parse(readFileSync(s,'utf8'))
const cli=(...args:string[])=>JSON.parse(execFileSync('target/debug/stemproof.exe',args,{encoding:'utf8'}))
const {purchase,privateTerms}=load(dir+'/approved.json')
const {digest}=cli('order',dir+'/approved.json')
const transactionHash=load(receipt+'/capture.json').hash
const editor=privateTerms[0].editor
const recipe='0100000afc80'+'00000000000afc80000000000001000000'.repeat(3)
const audio=['drums','bass','keys'].map(s=>'fixtures/audio/'+s+'.wav')
const proof=['--proof',receipt+'/proof.json','--policy','fixtures/trust/policy.json','--validators','fixtures/trust/validators.toml']
const order=receipt+'/order.json'
assert.deepEqual(load(order),{purchase,transactionHash})
const audit=cli('proof',order,...proof)
const {masterDigest}=cli('render',recipe,...audio,dir+'/'+Date.now()+'.wav')
assert.equal(masterDigest,'9045c001927a8db95600517e9f230c5a74de77f5081cd71ed50ccd24f037dbbc')
const editionDigest=createHash('sha256').update('StemProof/v1/edition\0')
  .update(Buffer.from(digest+transactionHash+editor+recipe+masterDigest,'hex')).digest('hex')
console.log({audit,digest,editionDigest,masterDigest})
if(approval){
  assert.equal(approval,editionDigest)
  const signature=execFileSync('pwsh',['-NoProfile','-File','scripts/fixtures/demo-keys.ps1','sign','editor',editionDigest],{encoding:'utf8'}).trim()
  const edition={transactionHash,editor,recipe,masterDigest,signature}
  const manifest=dir+'/manifest.json'
  writeFileSync(manifest,JSON.stringify({schema:'stemproof/package/1',purchase,privateTerms,edition}))
  mkdirSync('fixtures/masters',{recursive:true})
  const out='fixtures/masters/'+slot+'.wav'
  console.log(cli('package',manifest,...proof,'--brief','fixtures/briefs/'+slot+'.json','--drums',audio[0]!,'--bass',audio[1]!,'--keys',audio[2]!,'--out',out))
}
