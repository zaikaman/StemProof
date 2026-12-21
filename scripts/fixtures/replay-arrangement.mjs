import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import * as wasm from '../../generated/stemproof.js'
import { HISTORICAL_ARRANGEMENT as ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
import { paymentSummary } from '../../packages/stellar/src/lookup.ts'
import { reconstruct } from '../../packages/stellar/src/reconstruct.ts'

const out=resolve('dist/arrangement')
const read=name=>readFileSync(resolve('fixtures/receipts/arrangement',name))
const manifest=JSON.parse(read('manifest.json'))
const {purchase,edition}=manifest
const attempt=JSON.parse(read('attempt.json'))
assert.equal(purchase.checkout,ARRANGEMENT.checkout)
assert.equal(edition.transactionHash,attempt.txHash)
const proof=read('proof.json')
reconstruct(proof.toString(),attempt,ARRANGEMENT.networkPassphrase,'invocation')
wasm.initSync({module:readFileSync('generated/stemproof_bg.wasm')})
const enc=o=>Buffer.from(JSON.stringify(o))
const digest=Buffer.from(wasm.licenseOrderDigest(enc(purchase))).toString('hex')
const summary=paymentSummary({purchase,profile:ARRANGEMENT.epoch},attempt,digest)
assert.equal(summary.transfers.length,4)
assert.equal(new Set(summary.transfers.map(x=>x.payee)).size,3)
const recipe=Buffer.from(edition.recipe,'hex')
const sources=JSON.parse(readFileSync('fixtures/arrangement-catalog.json')).map(row=>{
  assert.match(row.audio,/^audio\/[a-z0-9-]+\.wav$/)
  const data=readFileSync('fixtures/'+row.audio)
  const {offset,channels,frames,digest}=JSON.parse(wasm.importRecording(data))
  assert.equal(digest,row.grant.source)
  const header=Buffer.alloc(5)
  header[0]=channels
  header.writeUInt32LE(frames*channels*2,1)
  return Buffer.concat([header,data.subarray(offset,offset+frames*channels*2)])
})
const packed=Buffer.concat([Buffer.from([sources.length]),...sources])
const wav=wasm.renderArrangement(recipe,packed)
const side=wasm.arrangementSidecar(read('manifest.json'),packed,proof)
const validators=readFileSync('fixtures/trust/validators.toml')
const verify=(wav,side,brief)=>JSON.parse(wasm.review(wav,side,brief,read('policy.json'),validators)).report
const report=verify(wav,side,read('brief.json'))
assert.equal(report.overall,'pass')
assert.equal(report.context.ledger,attempt.ledger)
assert.equal(report.context.transfers.length,4)
const mismatch=verify(wav,side,readFileSync('fixtures/briefs/b.json'))
assert.equal(mismatch.overall,'fail')
assert(mismatch.findings.some(f=>f.reason==='CAMPAIGN_MISMATCH'))
assert(mismatch.findings.some(f=>f.check==='settlement' && f.status==='pass'))
const changed=wav.slice()
changed[45]^=1
assert.equal(verify(changed,side,read('brief.json')).overall,'fail')
assert.notEqual(verify(wav,undefined,read('brief.json')).overall,'pass')
assert.throws(()=>wasm.arrangementSidecar(read('manifest.json'),packed,Buffer.alloc(0)))
assert.throws(()=>wasm.arrangementSidecar(read('manifest.json'),packed.subarray(0,-1),proof))
assert.throws(()=>wasm.arrangementSidecar(read('manifest.json'),Buffer.concat([packed,Buffer.of(1)]),proof))
const altered=structuredClone(manifest)
altered.privateTerms[0].flags^=256
assert.throws(()=>wasm.arrangementSidecar(enc(altered),packed,proof))
const replaced=structuredClone(manifest)
replaced.purchase.items[0].grantSignature=replaced.purchase.items[1].grantSignature
assert.throws(()=>wasm.arrangementSidecar(enc(replaced),packed,proof))
mkdirSync(out,{recursive:true})
for(const [file,data] of Object.entries({'master.wav':wav,'master.stpf':side,'policy.json':read('policy.json'),'validators.toml':validators,'brief.json':read('brief.json')})){
  writeFileSync(resolve(out,file),data)
}
const native=JSON.parse(execFileSync(resolve(process.platform==='win32'?'dist/stemproof.exe':'dist/stemproof'),
  ['verify','master.wav','--backup','master.stpf','--brief','brief.json','--policy','policy.json','--validators','validators.toml','--json'],{cwd:out,encoding:'utf8'}))
assert.deepEqual(native,report)

// Rehearsal client choices only. Never attribute a decision to the historical buyer.
const request = {
  editionDigest: report.context.editionDigest,
  frames: JSON.parse(wasm.importRecording(wav)).frames,
  label: 'Rehearsal master',
}
const clientBrief = fields => enc({
  ...JSON.parse(read('brief.json')),
  schema: 'stemproof/brief/2',
  editions: [{ ...request, approval: 'approved', ...fields }],
})
for (const [fields, status, code] of [
  [{}, 'pass', 0],
  [{ frames: request.frames - 1 }, 'fail', 1],
  [{ approval: 'currentRequired' }, 'unknown', 2],
]) {
  const brief = clientBrief(fields)
  const checked = verify(wav, side, brief)
  assert.equal(checked.overall, status)
  assert(checked.findings.some(f => f.check === 'edition' && f.status === status))
  assert(checked.findings.some(f => f.check === 'settlement' && f.status === 'pass'))
  writeFileSync(resolve(out, 'rehearsal-' + status + '.json'), brief)
  const cli = spawnSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
    ['verify', 'master.wav', '--backup', 'master.stpf', '--brief', 'rehearsal-' + status + '.json',
      '--policy', 'policy.json', '--validators', 'validators.toml', '--json'], { cwd: out, encoding: 'utf8' })
  assert.equal(cli.status, code)
  assert.deepEqual(JSON.parse(cli.stdout), checked)
}
assert(verify(changed, side, clientBrief({})).findings.some(f => f.check === 'edition' && f.status === 'unknown'))
console.log('Historical Stellar Testnet purchase verified offline in WASM and CLI',report.context.txHash,report.context.ledger)
console.table(summary.transfers)
console.log('Files in',out)
