// Operator only. The wallet stays outside this process. Run watch in a separate shell.
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { setTimeout as wait } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const {scValToNative,rpc,TransactionBuilder,Networks,Keypair,xdr,Asset}=createRequire(
  new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const [mode='',slot='',confirmation]=process.argv.slice(2)
assert(['watch','simulate','send'].includes(mode) && (['a','b'].includes(slot)||(mode==='simulate'&&slot==='negative')))
const dir='.local/'+slot
mkdirSync(dir,{recursive:true})
const db=new DatabaseSync('.local/attempts.sqlite')
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS attempts(
 id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL,
 signed TEXT NOT NULL, ack INTEGER, started INTEGER, capture TEXT)`)
const now=()=>Math.floor(Date.now()/1000)
const networkPassphrase=Networks.TESTNET
const url=execFileSync('pwsh',['-NoProfile','-File','scripts/assert-testnet.ps1','-NetworkProfile','testnet-p30-20261215'],{encoding:'utf8'}).trim()
assert.equal(url,'https://soroban-testnet.stellar.org')
const server=new rpc.Server(url,{timeout:10000})
const save=(file:string,data:unknown)=>writeFileSync(dir+'/'+file,JSON.stringify(data,null,2),{flag:'wx',flush:true})
async function watch(){
  // No access to the signed bytes is needed to watch the registered hash.
  while(!existsSync(".local/stop-watcher")){
    for(const row of db.prepare('SELECT hash FROM attempts WHERE capture IS NULL').all()){
      const hash=String(row.hash)
      db.prepare('UPDATE attempts SET ack=? WHERE hash=?').run(now(),hash)
      try {
        const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
          headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getTransaction',params:{hash}})})
        const r=(await response.json()).result
        if(!r||r.status==='NOT_FOUND')continue
        assert(['SUCCESS','FAILED'].includes(r.status))
        const tx=TransactionBuilder.fromXDR(r.envelopeXdr,networkPassphrase)
        assert.equal(Buffer.from(tx.hash()).toString('hex'),hash)
        const fee=xdr.TransactionResult.fromXDR(r.resultXdr,'base64').feeCharged.toString()
        assert(r.resultMetaXdr && r.ledger>0)
        const capture={hash,status:r.status,ledger:r.ledger,fee,envelopeXdr:r.envelopeXdr,resultXdr:r.resultXdr,resultMetaXdr:r.resultMetaXdr}
        db.prepare('UPDATE attempts SET capture=? WHERE hash=?').run(JSON.stringify(capture),hash)
        console.log('Provisional RPC result',hash,r.status)
      } catch { console.error('Lookup unavailable',hash) }
    }
    await wait(3000)
  }
}
async function checkout(){
  const order=JSON.parse(execFileSync('target/debug/stemproof.exe',['order',dir+'/approved.json'],{encoding:'utf8'}))
  const p=order.purchase
  const deployment=JSON.parse(readFileSync('fixtures/trust/deployment.json','utf8'))
  assert.equal(deployment.profile,'testnet-p30-20261215')
  assert.equal(deployment.checkout,p.checkout)
  assert.equal(deployment.wasmHash,'e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1')
  assert.equal(p.networkId,createHash('sha256').update(networkPassphrase).digest('hex'))
  assert.equal(p.nativeSac,Asset.native().contractId(networkPassphrase))
  assert(p.items.every((item:{price:string},i:number)=>item.price===(slot==='negative'&&i===2?'1':'20000000')))
  assert(!db.prepare('SELECT 1 FROM attempts WHERE id=?').get(p.orderId),'Reconcile existing attempt first')
  const expiry=Math.min(now()+600,...p.items.map((i:{acceptBefore:string})=>Number(i.acceptBefore)-1))
  assert(expiry>now())
  if(mode==='simulate'){
    const account=await server.getAccount(p.payer)
    const tx=new TransactionBuilder(account,{networkPassphrase,fee:'100',timebounds:{minTime:0,maxTime:expiry}})
      .addOperation(xdr.Operation.fromXDR(order.operation,'base64')).build()
    const sim=await server.simulateTransaction(tx)
    if(slot==='negative'){assert(rpc.Api.isSimulationError(sim));console.log('Simulation rejected. No wallet or submission.',sim.error.slice(0,1500));return}
    assert(rpc.Api.isSimulationSuccess(sim)&&sim.result&&!sim.restorePreamble,'Simulation failed or restoration required')
    const built=rpc.assembleTransaction(tx,sim).build()
    assert.equal(built.toEnvelope().value.tx.operations[0].toXDR('base64'),order.operation)
    assert.equal(Buffer.from(scValToNative(sim.result.retval)).toString('hex'),order.digest)
    assert(BigInt(built.fee)<=10000000n)
    const review={purchase:p,digest:order.digest,fee:built.fee,expires:expiry,hash:Buffer.from(built.hash()).toString('hex'),xdr:built.toXDR()}
    save('review.json',review)
    console.log(review)
    return
  }
  const review=JSON.parse(readFileSync(dir+'/review.json','utf8'))
  const signed=readFileSync(dir+'/wallet.xdr','utf8').trim()
  const tx=TransactionBuilder.fromXDR(signed,networkPassphrase)
  const hash=Buffer.from(tx.hash()).toString('hex')
  assert.equal(confirmation,hash,'Explicitly approve this exact hash')
  assert.equal(hash,review.hash)
  assert.equal(review.digest,order.digest)
  assert.deepEqual(review.purchase,p)
  const body=tx.toEnvelope().value.tx
  assert.equal(body.toXDR('base64'),TransactionBuilder.fromXDR(review.xdr,networkPassphrase).toEnvelope().value.tx.toXDR('base64'))
  assert(BigInt(tx.fee)<=10000000n)
  assert.equal(tx.source,p.payer)
  assert.equal(tx.memo.type,'none')
  assert.equal(body.operations.length,1)
  assert.equal(body.operations[0].toXDR('base64'),order.operation)
  assert.equal(tx.signatures.length,1)
  assert(Keypair.fromPublicKey(p.payer).verify(tx.hash(),tx.signatures[0].signature))
  assert(Number(tx.timeBounds.maxTime)===review.expires && review.expires<=expiry && review.expires>now())
  db.prepare('INSERT INTO attempts(id,hash,expires,signed) VALUES(?,?,?,?)').run(p.orderId,hash,review.expires,signed)
  for(let i=0;i<20;i++){
    await wait(1000)
    const row=db.prepare('SELECT ack,capture FROM attempts WHERE hash=?').get(hash)
    assert(row&&!row.capture)
    if(row.ack){
      assert.equal((await server.getTransaction(hash)).status,'NOT_FOUND')
      const changed=db.prepare('UPDATE attempts SET started=? WHERE hash=? AND started IS NULL AND ack>=? AND expires>? AND capture IS NULL')
        .run(now(),hash,now()-10,now()).changes
      assert.equal(changed,1,'Expired or unresolved')
      const result=await server.sendTransaction(tx)
      console.log('Submission response',hash,result.status)
      return
    }
  }
  throw Error('Watcher did not acknowledge. Unsent. Reconciliation required.')
}
if(mode==='watch')await watch()
else await checkout()
