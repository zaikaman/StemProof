import { confirmAssignment } from '../../../apps/studio/src/orders/assignments'
import { initSync, review, validateOrder } from '@stemproof/generated/stemproof.js'
import { Account, Keypair, SorobanDataBuilder, Transaction, TransactionBuilder } from '../../../packages/stellar/src/generated/checkout'
import { build, inspect, resolveProfile, type Policy, type SignedOrder } from '../../../packages/stellar/src/index'
import { createKeyFile } from '../../../apps/studio/src/keys/crypto'
import { encodeKeyFile, parseKeyFile } from '../../../apps/studio/src/keys/keyfile'
import { unlock } from '../../../apps/studio/src/keys/session'
import { storeSource } from '../../../apps/studio/src/media/sourceStore'
import { createProject, prepareProject } from '../../../apps/studio/src/orders/project'
import { createQuote, importQuote, type RequestFile } from '../../../apps/studio/src/offers/quote'
import { freeze } from '../../../apps/studio/src/offers/freeze'
import { revise, type Round } from '../../../apps/studio/src/offers/revise'
import { acceptConsent, makeOffer, parseOffer, signedPurchase } from '../../../apps/studio/src/offers/exchange'
import { signConsent } from '../../../apps/studio/src/offers/sign'
import { db } from '../../../apps/studio/src/orders/db'
import { saveOrder, getAttempts, readOrder } from '../../../apps/studio/src/orders/journal'
import { approve } from '../../../apps/studio/src/orders/approve'
import { submit } from '../../../apps/studio/src/orders/submit'
import { reconcile } from '../../../apps/studio/src/orders/reconcile'
import { resume } from '../../../apps/studio/src/orders/lock'
import { exportRecovery } from '../../../apps/studio/src/orders/recoveryFile'
import { ReceiptClient } from '../../../apps/studio/src/receipts/client'
import { verifyReceipt } from '../../../apps/studio/src/receipts/verify'

declare global {
  interface Window {
    checkout: typeof checkout
    collector(url: string, method: string): Promise<{status: number, body: string}>
    sent(): Promise<number>
  }
}

const client = new ReceiptClient('http://127.0.0.1:8787', async (input, options) => {
  const request = new Request(input, options)
  if (request.body || [...request.headers].length || request.credentials !== 'omit' ||
      request.referrerPolicy !== 'no-referrer') throw Error('Unexpected data sent to collector')
  const reply = await window.collector(request.url, request.method)
  return new Response(reply.body, { status: reply.status, headers: { 'content-type': 'application/json' } })
})

const files = () => Array.from(document.querySelector('input')!.files!)
const file = (name: string) => files().find(f => f.name === name)!
const bytes = async (name: string) => new Uint8Array(await file(name).arrayBuffer())
const encode = (x: unknown) => new TextEncoder().encode(JSON.stringify(x))
let policy: Policy
let canary: string
let key: string
const privateValues: string[] = []

async function init(prefix: string) {
  canary = prefix
  initSync({module: await bytes('stemproof_bg.wasm')})
  policy = JSON.parse(await file('policy.json').text())
}

async function signOrder(payer: string) {
  const sources = await Promise.all(['drums.wav','bass.wav','keys.wav'].map(name => storeSource(new File([file(name)], canary + '-' + name, {type:'audio/wav'}))))
  const sessions = await Promise.all(sources.map(async (_, slot) => {
    const password = crypto.randomUUID()
    const wrapped = await createKeyFile('musician', password, password)
    privateValues.push(password, wrapped.ciphertext)
    const reopen = () => unlock(parseKeyFile(encode(wrapped)), 'musician', password, wrapped.publicKey)
    policy.signers[slot]!.publicKey = wrapped.publicKey
    policy.signers[slot]!.displayLabel = canary + '-name-' + slot
    return { publicKey: wrapped.publicKey, reopen }
  }))
  const musicians=sessions.map((session,slot)=>{
    const person={name:policy.signers[slot]!.displayLabel,wallet:'',signer:session.publicKey}
    return {...person,confirmation:confirmAssignment(policy,slot,person)}
  })
  const {context, terms} = await prepareProject({
    people:{producer:'',client:'',musicians},
    ...createProject(), payer, editor:policy.signers[3]!.publicKey, validFrom:'100', validUntil:'3000000000',
  }, sources, policy)
  const quote = async (slot:number, price = '20000000') => {
    const source = sources[slot]!
    const request:RequestFile = { schema:'stemproof/request/1', ...context, terms, source:source.digest, slot }
    const proposal = {agreement:canary + '-agreement-' + slot, flags:127, price,
      payee:policy.signers[slot]!.payout!, acceptBefore:'3000000000'}
    const result = await createQuote(request,proposal,source,await sessions[slot]!.reopen())
    return importQuote(JSON.stringify(result),request,policy,source)
  }
  const quotes = await Promise.all([0,1,2].map(slot => quote(slot)))
  let round:Round = freeze(quotes,context,terms,sources,policy)
  const consent = async (slot:number) => signConsent(
    parseOffer(JSON.stringify(makeOffer(round,slot))),sources[slot]!,await sessions[slot]!.reopen())
  const oldConsent = JSON.stringify(await consent(1))
  round = acceptConsent(round,oldConsent)
  const replacement = [await quote(0,'21000000'),...quotes.slice(1)]
  if (revise(round,replacement,true,false) !== null) throw Error('Old consent round survived')
  round = freeze(replacement,context,terms,sources,policy)
  let staleRefused = false
  try { acceptConsent(round,oldConsent) } catch (error) {
    staleRefused = error instanceof Error && /stale/i.test(error.message)
  }
  for (const slot of [2,0,1]) round = acceptConsent(round,JSON.stringify(await consent(slot)))

  const order:SignedOrder = {profile:policy.epoch,purchase:signedPurchase(round),privateTerms:replacement.map(q=>q.privateTerms)}
  const digest = validateOrder(encode(order),encode(policy))
  if (digest !== round.digest) throw Error('WASM digest disagrees')
  key = (await saveOrder(order,digest)).key
  await db.projects.put({key, profile:policy.epoch, updatedAt:Date.now(), data:canary + '-local'})
  return { order, digest, staleRefused, signed:round.consents.filter(Boolean).length }
}

async function approveAndInterrupt() {
  const payer = Keypair.random()
  const account = payer.publicKey()
  const {order,digest,staleRefused,signed} = await signOrder(account)
  const profile = resolveProfile(policy.epoch)
  // Empty simulation data only. This payer has no account and the page is offline.
  const tx = build(order.purchase,new Account(account,'7'),profile)
  const unsigned = TransactionBuilder.cloneFrom(tx,{
    fee:'100', networkPassphrase:profile.networkPassphrase, sorobanData:new SorobanDataBuilder().build(),
  }).build()
  const candidate = {...inspect(order.purchase,unsigned.toXDR(),profile,false),profile:policy.epoch,digest,
    fresh:[false,false,false]}
  let historicalProofRefused = false
  const proof = await bytes('proof.json')
  const validators = await bytes('validators.toml')
  const {hash} = JSON.parse(await file('capture.json').text())
  try { verifyReceipt(order,hash,proof,encode(policy),validators) } catch (error) {
    historicalProofRefused = error instanceof Error && error.message.startsWith('Receipt verification failed')
  }
  let walletRefused = false
  try { await approve(key,candidate,{account,sign:async()=>{ throw Error('Wallet refused') }}) }
  catch (error) { walletRefused = error instanceof Error && error.message === 'Wallet refused' }
  if ((await readOrder(key)).status !== 'approval' || (await getAttempts(key)).length) throw Error('Refusal changed journal')
  let approvals = 0
  const wallet = {account,sign:async (xdr:string) => {
    approvals++
    const transaction = new Transaction(xdr,profile.networkPassphrase)
    transaction.sign(payer)
    return transaction.toXDR()
  }}
  const clicks = await Promise.allSettled([approve(key,candidate,wallet),approve(key,candidate,wallet)])
  const accepted = clicks.filter(result => result.status === 'fulfilled')
  if (!accepted.length) throw (clicks[0] as PromiseRejectedResult).reason
  if (accepted.length !== 1) throw Error('Duplicate wallet approval')
  try {
    await submit(key,accepted[0]!.value,async (epoch,hash) => {
      await client.register(epoch,hash)
      throw Error('Lost acknowledgement')
    })
    throw Error('Missing acknowledgement did not block submission')
  } catch (error) {
    if (!(error instanceof Error && error.message === 'Lost acknowledgement')) throw error
  }
  return {staleRefused,walletRefused,signed,approvals,historicalProofRefused,
    stage:(await getAttempts(key))[0]?.stage,status:(await readOrder(key)).status}
}

async function reopen() {
  const rows = await db.orders.toArray()
  if (rows.length !== 1) throw Error('Expected one durable order')
  key = rows[0]!.key
  const row = await reconcile(key,client.status.bind(client))
  const attempts = await getAttempts(key)
  return {status:row.status,stage:attempts[0]?.stage,attempts:attempts.length,proofs:await db.proofs.count()}
}

async function resumeTwice() {
  const token = await resume(key)
  const click = () => submit(key,token,client.register.bind(client))
  // Both clicks race. One request remains in flight until the tab exits.
  void Promise.allSettled([click(),click()])
}

async function cannotResume() {
  try { await resume(key); return false } catch { return true }
}

async function inventory() {
  const snapshots = await exportRecovery(key,policy)
  const raw = new TextDecoder().decode(snapshots[0])
  const journal = JSON.parse(raw)
  const publicBytes = atob((await getAttempts(key))[0]!.envelopeXdr)
  return {
    publicClean: [canary,...privateValues].every(value => !publicBytes.includes(value)),
    journalClean: [canary+'-name',canary+'-local',...privateValues].every(value => !raw.includes(value)),
    privateTermsPreserved: [0,1,2].every(slot => journal.privateTerms[slot].agreement === canary+'-agreement-'+slot),
    fields:Object.keys(journal).sort(), files:snapshots.length,
  }
}

async function replay(change?: string) {
  const trust = await bytes('policy.json')
  const validators = await bytes('validators.toml')
  const {manifest} = JSON.parse(review(await bytes('a.wav'),undefined,await bytes('a.json'),trust,validators))
  const {purchase,privateTerms,edition} = manifest
  const proof = await bytes('proof.json')
  const original = verifyReceipt({profile:policy.epoch,purchase,privateTerms},edition.transactionHash,
    proof,trust,validators)
  if (!change) return original
  const other = purchase.items[1].payee
  const edited = JSON.parse(new TextDecoder().decode(trust))
  switch (change) {
    case 'contract': purchase.checkout = purchase.nativeSac; break
    case 'asset': purchase.nativeSac = purchase.checkout; break
    case 'payer': purchase.payer = other; break
    case 'amount': purchase.items[0].price = String(BigInt(purchase.items[0].price)+1n); break
    case 'destination': purchase.items[0].payee = other; break
    case 'order': purchase.orderId = '00'.repeat(32); break
    case 'policy': edited.lastLedger = original.ledger - 1; break
    case 'ledger': break
    default: throw Error('Unknown mutation')
  }
  return verifyReceipt({profile:policy.epoch,purchase,privateTerms},edition.transactionHash,
    proof,encode(edited),validators,original.ledger + Number(change === 'ledger'))
}

const checkout = {init,approveAndInterrupt,reopen,resumeTwice,cannotResume,inventory,replay}
window.checkout = checkout
