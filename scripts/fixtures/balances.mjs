import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {rpc,Address,xdr,Networks}=createRequire(new URL('../../packages/stellar/package.json',import.meta.url))('@stellar/stellar-sdk')
const roster=JSON.parse(readFileSync('fixtures/trust/policy.json','utf8')).signers.filter(s=>s.role==='musician')
const server=new rpc.Server('https://soroban-testnet.stellar.org',{timeout:15000})
assert.equal((await server.getNetwork()).passphrase,Networks.TESTNET)
const keys=roster.slice(0,3).map(r=>xdr.LedgerKey.account(new xdr.LedgerKeyAccount({
  accountId:Address.fromString(r.payout).toScAddress().accountId})))
const result=await server.getLedgerEntries(...keys)
const balances=keys.map((k,i)=>{
  const entry=result.entries.find(e=>e.key.toXDR('base64')===k.toXDR('base64'))
  return {payee:roster[i].payout,balance:entry?entry.val.account.balance.toString():null}
})
console.log(JSON.stringify({ledger:result.latestLedger,balances},null,2))
