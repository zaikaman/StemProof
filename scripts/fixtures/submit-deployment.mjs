// One reviewed deployment transaction. Never used by status polling or tests.
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const {TransactionBuilder,Networks,Keypair,Asset,Address,rpc}=createRequire(
  new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const [stage,hash]=process.argv.slice(2)
assert(['upload','constructor'].includes(stage))
const url=execFileSync('pwsh',['-NoProfile','-File','scripts/assert-testnet.ps1','-NetworkProfile','testnet-p30-20261218-v2-1'],{encoding:'utf8'}).trim()
assert.equal(url,'https://soroban-testnet.stellar.org')
const file='.local/'+stage
const review=JSON.parse(readFileSync(file+'.json','utf8'))
const tx=TransactionBuilder.fromXDR(review.xdr,Networks.TESTNET)
assert.equal(Buffer.from(tx.hash()).toString('hex'),hash)
assert.equal(review.hash,hash)
assert.equal(tx.source,review.payer)
assert.equal(tx.operations.length,1)
assert(!tx.operations[0].source)
assert(BigInt(tx.fee)<=(stage==='upload'?100000000n:100000000n))
assert(Number(tx.timeBounds.maxTime)>Date.now()/1000)
const wasmHash='b8501c885aab74800352a375f35df7e986be45db091f3977dddd0a29643b8115'
const op=tx.operations[0].func
if(stage==='upload'){
  assert.equal(createHash('sha256').update(op.value).digest('hex'),wasmHash)
}else{
  const call=op.createContractV2
  assert.equal(Buffer.from(call.executable.wasmHash.value).toString('hex'),wasmHash)
  assert.equal(call.constructorArgs.length,1)
  assert.equal(Address.fromScVal(call.constructorArgs[0]).toString(),Asset.native().contractId(Networks.TESTNET))
  assert.equal(Address.fromScAddress(call.contractIdPreimage.fromAddress.address).toString(),review.payer)
  assert.equal(Buffer.from(call.contractIdPreimage.fromAddress.salt.value).toString('hex'),review.salt)
}
const local=process.env.LOCALAPPDATA+'/StemProof/'
const signed=execFileSync(local+'tools/bin/stellar.exe',['tx','sign','--sign-with-key','standing-deploy',
  '--network-passphrase',Networks.TESTNET,'--rpc-url',url,'--config-dir',local+'standing-v2','--no-cache'],
  {input:review.xdr,encoding:'utf8'}).trim()
const candidate=TransactionBuilder.fromXDR(signed,Networks.TESTNET)
assert.equal(Buffer.from(candidate.hash()).toString('hex'),hash)
assert(Keypair.fromPublicKey(tx.source).verify(candidate.hash(),candidate.signatures[0].signature))
writeFileSync(file+'.started',hash,{flag:'wx',flush:true})
const result=await new rpc.Server(url,{timeout:60000}).sendTransaction(candidate)
console.log(hash,result.status)
