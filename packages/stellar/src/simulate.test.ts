import index from '../../../fixtures/index.json'
import { expect, test, vi } from 'vitest'
import { Networks, SorobanDataBuilder, Transaction, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import capture from '../../../fixtures/receipts/a/capture.json'
import { purchase } from '../../../fixtures/receipts/a/order.json'
import { resolveProfile } from './network.ts'
import { TESTNET_IDENTITY } from './identity.ts'
const TESTNET = resolveProfile(TESTNET_IDENTITY.epoch)
import { checkFunding, simulate } from './simulate.ts'

const server = vi.hoisted(()=>({
  getNetwork:vi.fn(),getLatestLedger:vi.fn(),getLedgerEntries:vi.fn(),simulateTransaction:vi.fn(),
}))
vi.mock('./network.ts',async original=>({
  ...await original<typeof import('./network.ts')>(),rpcServer:()=>server,
}))

test('simulation matches saved resources, and stops for restoration, failed preflight, invalid authorization or fee',async()=>{
  vi.useFakeTimers()
  try {
    vi.setSystemTime(Number(purchase.items[0]!.validFrom)*1000)
    const envelope = new Transaction(capture.envelopeXdr,Networks.TESTNET).toEnvelope()
    const meta = xdr.TransactionMeta.fromXDR(capture.resultMetaXdr,'base64')
    if (envelope.type!=='envelopeTypeTx' || envelope.value.tx.ext.type!=='sorobanData' ||
        meta.type!=='v4') throw Error('Missing fixture data')
    const sorobanData = envelope.value.tx.ext.value
    const {readOnly,readWrite} = sorobanData.resources.footprint
    const payer = meta.value.operations[0]!.changes.find(c=>c.type==='ledgerEntryState')
    if (payer?.type!=='ledgerEntryState') throw Error('Missing fixture payer')
    const retval = meta.value.sorobanMeta!.returnValue!
    const ledger = capture.ledger
    const sim = {
      _parsed:true,latestLedger:ledger,transactionData:new SorobanDataBuilder(sorobanData),
      result:{retval,auth:[]},minResourceFee:sorobanData.resourceFee.toString(),
    }
    const digest = index.artifacts.find(a=>a.parentEdition)!.cli!.orderDigest
    const run = () => simulate(purchase,digest,TESTNET)
    server.getNetwork.mockResolvedValue({passphrase:Networks.TESTNET,protocolVersion:30})
    server.getLatestLedger.mockResolvedValue({sequence:ledger,protocolVersion:30,closeTime:Number(purchase.items[0]!.validFrom),
      headerXdr:{ledgerSeq:ledger,ledgerVersion:30,baseReserve:5000000}})
    const contract = xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({
      executable:xdr.ContractExecutable.contractExecutableWasm(Buffer.from(TESTNET.deploymentWasmHash,'hex')),storage:null,
    }))
    server.getLedgerEntries.mockImplementation((instanceKey:xdr.LedgerKey,payerKey:xdr.LedgerKey)=>{
      expect(readOnly.map(k=>k.toXDR('base64'))).toContain(instanceKey.toXDR('base64'))
      expect(readWrite.map(k=>k.toXDR('base64'))).toContain(payerKey.toXDR('base64'))
      return {latestLedger:ledger, entries:[
        {key:instanceKey,val:{type:'contractData',value:{val:contract}}},
        {key:payerKey,val:payer.value.data},
      ]}
    })
    server.simulateTransaction.mockResolvedValue(sim)
    await expect(run()).resolves.toMatchObject({digest,feeStroops:String(envelope.value.tx.fee),fresh:[true,true,true]})
    const candidate = await run()
    expect(candidate.availableStroops).toMatch(/^\d+$/)
    expect(await checkFunding(purchase,candidate,TESTNET)).toEqual({ledger,availableStroops:candidate.availableStroops})
    await expect(checkFunding(purchase,{...candidate,sequence:'0'},TESTNET)).rejects.toThrow()
    for(const change of [
      {restorePreamble:{transactionData:sim.transactionData}}, {error:'host error'}, {latestLedger:1},
      {minResourceFee:'0'}, {result:{retval:xdr.ScVal.scvVoid(),auth:[]}},
      {result:{retval,auth:[{},{}]}},
    ]) {
      server.simulateTransaction.mockResolvedValue({...sim,...change})
      await expect(run()).rejects.toThrow()
    }
  } finally {
    vi.useRealTimers()
  }
})
