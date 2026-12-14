import {createRequire} from 'node:module'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {createHash,randomBytes} from 'node:crypto'
const {Address,Asset,Networks,Operation,TransactionBuilder,StrKey,rpc}=createRequire(
  new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const [payer,stage,nativeSac,url]=process.argv.slice(2)
if(!StrKey.isValidEd25519PublicKey(payer)||!['upload','constructor'].includes(stage)||
   url!=='https://soroban-testnet.stellar.org'||nativeSac!==Asset.native().contractId(Networks.TESTNET))
  throw Error('Invalid testnet simulation profile')
const wasm=readFileSync('target/wasm32v1-none/release/stemproof_checkout.wasm')
const wasmHash=createHash('sha256').update(wasm).digest()
if(wasmHash.toString('hex')!=='e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1')
  throw Error('Re-review changed contract before simulation')
const server=new rpc.Server(url,{timeout:10000})
const account=await server.getAccount(payer)
if(existsSync('.local/'+stage+'.started'))throw Error('Reconcile existing attempt first')
const salt=stage==='constructor'&&existsSync('.local/expired-constructor.json')?
  Buffer.from(JSON.parse(readFileSync('.local/expired-constructor.json','utf8')).salt,'hex'):randomBytes(32)
const op=stage==='upload'?Operation.uploadContractWasm({wasm}):Operation.createCustomContract({
  address:new Address(payer),wasmHash,salt,constructorArgs:[new Address(nativeSac).toScVal()]})
const tx=new TransactionBuilder(account,{fee:'100',networkPassphrase:Networks.TESTNET})
  .addOperation(op).setTimeout(300).build()
const result=await server.simulateTransaction(tx)
if(!rpc.Api.isSimulationSuccess(result)||result.restorePreamble||!result.result)
  throw Error('Simulation unavailable or requires restoration')
const built=rpc.assembleTransaction(tx,result).build()
mkdirSync(".local",{recursive:true})
const review={stage,payer,nativeSac,wasmHash:wasmHash.toString('hex'),network:Networks.TESTNET,
  salt:stage==='constructor'?salt.toString('hex'):null,minimumResourceStroops:result.minResourceFee,
  proposedFeeStroops:built.fee,hash:Buffer.from(built.hash()).toString("hex"),submitted:false}
writeFileSync(".local/"+stage+".json",JSON.stringify({...review,xdr:built.toXDR()}),{flush:true})
console.log(review)


