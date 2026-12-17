import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const {Networks,TransactionBuilder,Address,Asset,xdr}=createRequire(
  new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const rpc=execFileSync('pwsh',['-NoProfile','-File','scripts/assert-testnet.ps1','-NetworkProfile','testnet-p30-20261218-v2-1'],{encoding:'utf8'}).trim()
assert.equal(rpc,'https://soroban-testnet.stellar.org')
const review=JSON.parse(readFileSync('.local/constructor.json','utf8'))
const cli=process.env.LOCALAPPDATA+'/StemProof/tools/bin/stellar.exe'
const net=['--network-passphrase',Networks.TESTNET,'--rpc-url',rpc,'--no-cache']
const checkout=execFileSync(cli,['contract','id','wasm','--source-account',review.payer,'--salt',review.salt,...net],{encoding:'utf8'}).trim()
const r=await fetch(rpc,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',method:'getTransaction',params:{hash:review.hash},id:1})})
const {result}=await r.json()
assert.equal(result.status,'SUCCESS')
const tx=TransactionBuilder.fromXDR(result.envelopeXdr,Networks.TESTNET)
assert.equal(Buffer.from(tx.hash()).toString('hex'),review.hash)
assert.equal(tx.source,review.payer)
assert.equal(tx.operations.length,1)
const call=tx.operations[0].func.createContractV2
assert.equal(Buffer.from(call.contractIdPreimage.fromAddress.salt.value).toString('hex'),review.salt)
assert.equal(Address.fromScAddress(call.contractIdPreimage.fromAddress.address).toString(),review.payer)
assert.equal(call.constructorArgs.length,1)
const nativeSac=Address.fromScVal(call.constructorArgs[0]).toString()
assert.equal(nativeSac,Asset.native().contractId(Networks.TESTNET))
const wasmHash=Buffer.from(call.executable.wasmHash.value).toString('hex')
assert.equal(wasmHash,'b8501c885aab74800352a375f35df7e986be45db091f3977dddd0a29643b8115')
execFileSync(cli,['contract','fetch','--id',checkout,...net,'--out-file','target/readback.wasm'])
for(const path of ['target/readback.wasm','target/wasm32v1-none/release/stemproof_checkout.wasm']){
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),wasmHash)
}
const fee=xdr.TransactionResult.fromXDR(result.resultXdr,'base64').feeCharged.toString()
const record={profile:'testnet-p30-20261218-v2-1',checkout,nativeSac,wasmHash,ledger:result.ledger,transactionHash:review.hash,fee}
writeFileSync('fixtures/trust/deployment.json',JSON.stringify(record,null,2)+'\n',{flag:'wx'})
console.log(record)
