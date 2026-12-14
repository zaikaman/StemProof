import {DatabaseSync} from 'node:sqlite'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
const {Networks,TransactionBuilder,xdr}=createRequire(new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const db=new DatabaseSync('.local/attempts.sqlite',{readOnly:true})
for(const name of ['a','b']){
  const dir='fixtures/receipts/'+name
  mkdirSync(dir,{recursive:true})
  const review=JSON.parse(readFileSync('.local/'+name+'/review.json','utf8'))
  const row=db.prepare('SELECT capture FROM attempts WHERE hash=?').get(review.hash)
  const capture=JSON.parse(row.capture)
  assert.equal(capture.status,'SUCCESS')
  const tx=TransactionBuilder.fromXDR(capture.envelopeXdr,Networks.TESTNET)
  assert.equal(Buffer.from(tx.hash()).toString('hex'),capture.hash)
  assert.equal(review.hash,capture.hash)
  const meta=xdr.TransactionMeta.fromXDR(capture.resultMetaXdr,'base64')
  assert.equal(meta.value.operations.length,1)
  const changes=meta.value.operations[0].changes
  console.log(name,capture.ledger,capture.hash,capture.fee,changes.map(c=>c.type))
  writeFileSync(dir+'/capture.json',JSON.stringify(capture,null,2)+'\n',{flag:'wx'})
  writeFileSync(dir+'/order.json',JSON.stringify({purchase:review.purchase,transactionHash:capture.hash},null,2)+'\n',{flag:'wx'})
}
