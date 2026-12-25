import { describe, expect, test } from 'vitest'
import { Account, Keypair, Networks, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk'
import order from '../../../fixtures/receipts/a/order.json'
import capture from '../../../fixtures/receipts/a/capture.json'
import { resolveProfile, assertActive, rpcServer } from './network.ts'
import { build } from './build.ts'
import { inspect } from './inspect.ts'
import { preflight, spendable } from './simulate.ts'
import { simulationError } from './errors.ts'

const profile = resolveProfile('testnet-p30-20261218-v2-1')
const p = order.purchase
const historic = new Transaction(capture.envelopeXdr, Networks.TESTNET)
const envelope = historic.toEnvelope()
if (envelope.type !== 'envelopeTypeTx') throw Error('Unexpected fixture')
const tx = envelope.value.tx
const op = tx.operations[0]!
const encode = (body: Partial<typeof tx>) => xdr.TransactionEnvelope.envelopeTypeTx(
  new xdr.TransactionV1Envelope({tx:new xdr.Transaction({...tx,...body}),signatures:[]}),
).toXDR('base64')
const unsigned = encode({})
const decoded = () => inspect(p,unsigned,profile,false)

describe('checkout XDR inspection', () => {
  test('historical payer signature, hash and generated invocation match Rust', () => {
    expect(inspect(p,capture.envelopeXdr,profile)).toEqual({...decoded(), envelopeXdr:capture.envelopeXdr, txHash:order.transactionHash})
    expect(() => inspect(p,unsigned,profile)).toThrow()
    expect(() => inspect(p,capture.envelopeXdr,{...profile,networkPassphrase: Networks.PUBLIC} as unknown as typeof profile)).toThrow()
    expect(() => inspect({...p,payer:p.items[0]!.payee},unsigned,profile,false)).toThrow()
    expect(() => inspect({...p,items:p.items.toReversed()},unsigned,profile,false)).toThrow()
    expect(() => inspect({...p,items:p.items.map(i=>({...i,payee:'M'+i.payee.slice(1)}))},unsigned,profile,false)).toThrow()
  })
  test('review binds fee, sequence, bounds, restoration metadata and complete transaction body', () => {
    const reviewed = {...decoded(),fresh:[false,false,true],digest:'0'.repeat(64),profile:profile.epoch}
    expect(inspect(p,capture.envelopeXdr,profile,true,reviewed).txHash).toBe(order.transactionHash)
    for (const change of [{fee:tx.fee+1},{seqNum:tx.seqNum+1n},
      {cond:xdr.Preconditions.precondTime(new xdr.TimeBounds({minTime:0n,maxTime:1797272400n}))}]) {
      expect(() => inspect(p,encode(change),profile,false,reviewed)).toThrow()
    }
    if (tx.ext.type !== 'sorobanData') throw Error('Unexpected fixture')
    const baseData = tx.ext.value
    const persistentIdx = baseData.resources.footprint.readWrite.findIndex(k =>
      k.type === 'contractCode' || (k.type === 'contractData' && k.value.durability.name === 'persistent'))
    expect(persistentIdx).toBeGreaterThanOrEqual(0)
    const withExt = (indices: number[], resourceFee = baseData.resourceFee) => encode({
      ext: xdr.TransactionExt.sorobanData(new xdr.SorobanTransactionData({
        ...baseData,
        resourceFee,
        ext: xdr.SorobanTransactionDataExt.resourceExt(new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: indices })),
      })),
    })
    expect(inspect(p, withExt([persistentIdx]), profile, false).archivedSorobanEntries).toEqual([persistentIdx])
    expect(() => inspect(p, withExt([persistentIdx]), profile, false, reviewed)).toThrow()
    expect(() => inspect(p, withExt([]), profile, false)).toThrow()
    expect(() => inspect(p, withExt([persistentIdx, persistentIdx]), profile, false)).toThrow()
    expect(() => inspect(p, withExt([99]), profile, false)).toThrow()
    expect(() => inspect(p, withExt([persistentIdx], 0n), profile, false)).toThrow()
    expect(() => inspect(p, withExt([persistentIdx], BigInt(tx.fee)), profile, false)).toThrow()
  })
  test('rejects source override, extra operation, memo, fee bump, absent or extra auth, and altered nested calls', () => {
    if(op.body.type !== 'invokeHostFunction') throw Error('Unexpected fixture')
    const value = op.body.value
    const auth = value.auth[0]!
    const children = auth.rootInvocation.subInvocations
    const swapped = new xdr.SorobanAuthorizationEntry({...auth,rootInvocation:new xdr.SorobanAuthorizedInvocation({
      ...auth.rootInvocation,subInvocations:children.toReversed(),
    })})
    const badOps = [[],[auth,auth],[swapped]].map(entries=>new xdr.Operation({...op,body:xdr.OperationBody.invokeHostFunction(
      new xdr.InvokeHostFunctionOp({...value,auth:entries}),
    )}))
    for (const body of [
      {memo:xdr.Memo.memoText('oops')}, {operations:[op,op]},
      {operations:[new xdr.Operation({...op,sourceAccount:tx.sourceAccount})]},
      ...badOps.map(o=>({operations:[o]})), {cond:xdr.Preconditions.precondNone()},
    ]) expect(() => inspect(p,encode(body),profile,false)).toThrow()
    const bump = TransactionBuilder.buildFeeBumpTransaction(p.payer,'200000',historic,Networks.TESTNET)
    expect(() => inspect(p,bump.toXDR(),profile)).toThrow()
  })
  test('bounds are finite, within fifteen minutes and strictly before acceptance', () => {
    const make=(now:number)=>build(p,new Account(p.payer,'7'),profile,now)
    const start=Number(p.items[0]!.validFrom),end=Number(p.items[0]!.validUntil)
    expect(()=>make(start-1)).toThrow(/NotYetValid/)
    expect(make(start).timeBounds?.maxTime).toBe(String(start+900))
    expect(make(end-2).timeBounds?.maxTime).toBe(String(end-1))
    expect(()=>make(end-1)).toThrow(/Expired/)
  })
  test('a different payer signature cannot authorize the same hash', () => {
    const wrong = new Transaction(unsigned,Networks.TESTNET)
    wrong.sign(Keypair.random())
    expect(()=>inspect(p,wrong.toXDR(),profile)).toThrow()
  })
})

test('profile and current ledger must match the approved testnet deployment',async()=>{
  expect(()=>resolveProfile('public')).toThrow()
  expect(()=>resolveProfile('mainnet')).toThrow()
  const historical = resolveProfile('testnet-p30-20261219-v3-1')
  expect(() => assertActive(historical)).toThrow()
  for (const key of Object.keys(profile)) {
    expect(() => rpcServer({ ...profile, [key]: null }), key).toThrow()
  }
  expect(rpcServer(profile)).toBe(rpcServer(historical))
})
test('reserve, sponsorship and liabilities reduce funds available for the three transfers',()=>{
  expect(spendable(80000000n,5000000n,2,1,2,1000000n)).toBe(64000000n)
  expect(()=>preflight(p,[false,false,true],60000000n,5000000n,100n)).toThrow(/InsufficientFunds/)
  expect(()=>preflight({...p,items:p.items.map(i=>i.slot===2?{...i,price:'1'}:i)},[false,false,true],100000000n,5000000n,100n)).toThrow(/TransferFailed/)
  expect(()=>preflight(p,[false,false,true],100000000n,5000000n,100n)).not.toThrow()
})
test('explicit contract errors are distinguishable from unknown simulation failures',()=>{
  expect(simulationError('HostError: Error(Contract, #5)').code).toBe('AlreadySettled')
  expect(simulationError('HostError: Error(Contract, #6)').code).toBe('OrderConflict')
  expect(simulationError('diagnostics unavailable').code).toBe('SimulationFailed')
})

describe('v2.1 self-owned slot encoding and preflight', () => {
  test('encodes 1 or 2 self-owned slots with zero price and only external transfer auths', () => {
    const account = new Account(p.payer, '7')
    const oneSelf = {
      ...p,
      items: p.items.map((item, idx) =>
        idx === 0 ? { ...item, payee: p.payer, price: '0' } : item,
      ),
    }
    const txOne = build(oneSelf, account, profile, Number(p.items[0]!.validFrom))
    const rawOne = txOne.toEnvelope()
    if (rawOne.type !== 'envelopeTypeTx') throw Error('Unexpected envelope')
    const assembledOne = xdr.TransactionEnvelope.envelopeTypeTx(
      new xdr.TransactionV1Envelope({
        tx: new xdr.Transaction({ ...rawOne.value.tx, fee: tx.fee, ext: tx.ext }),
        signatures: [],
      }),
    ).toXDR('base64')
    const decodedOne = inspect(oneSelf, assembledOne, profile, false)
    expect(decodedOne.txHash).toMatch(/^[a-f0-9]{64}$/)
    const opOne = txOne.operations[0]
    expect(opOne?.type).toBe('invokeHostFunction')
    if (opOne?.type === 'invokeHostFunction') {
      expect(opOne.auth?.[0]?.rootInvocation.subInvocations).toHaveLength(2)
    }
    // Self-owned slot marked fresh does not trigger TransferFailed reserve check.
    expect(() => preflight(oneSelf, [true, false, false], 80_000_000n, 5_000_000n, 100n)).not.toThrow()

    // 2 self-owned slots with same payee/musician and distinct sources encode 1 external transfer.
    const twoSelf = {
      ...p,
      items: p.items.map((item, idx) =>
        idx < 2
          ? {
              ...item,
              payee: p.payer,
              musician: p.items[0]!.musician,
              minPrice: '0',
              price: '0',
            }
          : item,
      ),
    }
    const txTwo = build(twoSelf, account, profile, Number(p.items[0]!.validFrom))
    const opTwo = txTwo.operations[0]
    if (opTwo?.type === 'invokeHostFunction') {
      expect(opTwo.auth?.[0]?.rootInvocation.subInvocations).toHaveLength(1)
    }

    // Reject self-owned with price > 0, duplicate source across self-owned, external minPrice == 0, and 3 self-owned.
    const badPrice = {
      ...p,
      items: p.items.map((item, idx) => (idx === 0 ? { ...item, payee: p.payer, price: '100' } : item)),
    }
    expect(() => build(badPrice, account, profile, Number(p.items[0]!.validFrom))).toThrow(/InvalidItems/)

    const dupSource = {
      ...twoSelf,
      items: twoSelf.items.map((item, idx) =>
        idx === 1 ? { ...item, source: twoSelf.items[0]!.source } : item,
      ),
    }
    expect(() => build(dupSource, account, profile, Number(p.items[0]!.validFrom))).toThrow(/InvalidItems/)

    const threeSelf = {
      ...twoSelf,
      items: twoSelf.items.map((item, idx) =>
        idx === 2 ? { ...item, payee: p.payer, musician: p.items[0]!.musician, minPrice: '0', price: '0' } : item,
      ),
    }
    expect(() => build(threeSelf, account, profile, Number(p.items[0]!.validFrom))).toThrow(/InvalidItems/)

    const zeroExternalMin = {
      ...p,
      items: p.items.map((item, idx) => (idx === 2 ? { ...item, minPrice: '0' } : item)),
    }
    expect(() => build(zeroExternalMin, account, profile, Number(p.items[0]!.validFrom))).toThrow(/InvalidItems/)
  })
})
