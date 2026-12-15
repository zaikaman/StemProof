import { useEffect, useState, type FormEvent } from 'react'
import { liveQuery } from 'dexie'
import { Mark, homeHref } from '@stemproof/ui/site'
import { resolveProfile, type Policy, type SignedOrder } from '@stemproof/stellar'
import { validateOrder, validatePolicy } from '@stemproof/generated/stemproof.js'
import { Sleeve, Engraving } from './Sleeve'
import { KeyManager } from './keys/KeyManager'
import type { KeySession } from './keys/session'
import { MusicianReview } from './offers/MusicianReview'
import { ProjectForm } from './orders/ProjectForm'
import { db, type OrderRecord } from './orders/db'
import { saveOrder } from './orders/journal'
import { OrderHistory } from './orders/OrderHistory'
import { CheckoutReview } from './orders/CheckoutReview'
import { ReceiptPanel } from './receipts/ReceiptPanel'
import { ReceiptClient } from './receipts/client'
import { resumeCollection } from './receipts/collect'
import a from '../../../fixtures/receipts/a/order.json'
import b from '../../../fixtures/receipts/b/order.json'
import { formatXlm, totalStroops } from './orders/money'

type Trust = {policy:Policy, bytes:Uint8Array, validators:Uint8Array}
const collector = new ReceiptClient(import.meta.env.VITE_RECEIPT_ORIGIN || 'http://127.0.0.1:8787')

async function read(file:FormDataEntryValue|null) {
  if (!(file instanceof File) || !file.size || file.size>131072) throw Error('Select both trust files, up to 128 KiB each.')
  return new Uint8Array(await file.arrayBuffer())
}

function TrustFiles({onOpen}:{onOpen:(trust:Trust)=>void}) {
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  async function load(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    const data = new FormData(event.currentTarget)
    try {
      const [bytes,validators] = await Promise.all([read(data.get('policy')),read(data.get('validators'))])
      validatePolicy(bytes,validators)
      const policy:Policy = JSON.parse(new TextDecoder().decode(bytes))
      const network = resolveProfile(policy.epoch)
      if (policy.checkout !== network.checkout || policy.networkPassphrase !== network.networkPassphrase ||
          policy.deploymentWasmHash !== network.deploymentWasmHash || policy.nativeSac !== network.nativeSac ||
          policy.firstLedger < network.firstLedger) throw Error('This policy does not match the enrolled testnet deployment.')
      onOpen({bytes,validators,policy})
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid policy or mismatched validator snapshot. Check the independent originals.')
    } finally { setBusy(false) }
  }
  return <section><h2>Open a testnet workspace</h2>
    <p>Choose files from an independent reviewer who confirmed the deployment, signing keys and payouts.
      Use a current policy for new payments. Loading these files resumes checks on earlier orders.</p>
    <form onSubmit={load}><fieldset disabled={busy}>
      <label>Reviewed policy<input name="policy" type="file" required accept=".json"/></label>
      <label>Validator snapshot<input name="validators" type="file" required accept=".toml"/></label>
      <button>Check trust files</button>
    </fieldset></form>
    {error && <p role="alert">{error}</p>}
  </section>
}

function Workspace({trust,close}:{trust:Trust,close:()=>void}) {
  const {policy,bytes,validators} = trust
  const [view,setView] = useState<'history'|'project'|'review'>('history')
  const [key,setKey] = useState('')
  const [order,setOrder] = useState<OrderRecord>()
  const [error,setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void resumeCollection(bytes,validators,collector,controller.signal).catch(() => setError('Evidence polling stopped. Reopen the workspace to retry.'))
    return () => controller.abort()
  },[bytes,validators])
  useEffect(() => {
    if (!key) return
    const sub = liveQuery(() => db.orders.get(key)).subscribe({
      next:setOrder,error:()=>setError('Order unavailable. Check local storage.'),
    })
    return () => sub.unsubscribe()
  },[key])
  function select(id:string) {
    setKey(id)
    setView('review')
    setError('')
    window.scrollTo(0,0)
  }
  async function save(value:SignedOrder) {
    const digest = validateOrder(new TextEncoder().encode(JSON.stringify(value)),bytes)
    const saved = await saveOrder(value,digest)
    select(saved.key)
  }
  return <>
    <div className="tools">

      <button aria-pressed={view==='project'} onClick={()=>setView('project')}>New project</button>
      <button aria-pressed={view==='history'} onClick={()=>setView('history')}>Orders</button>
      <button onClick={close}>Change trust files</button>
    </div>
    <p className="policy"><span>{policy.epoch}</span> · Ledgers {policy.firstLedger}–{policy.lastLedger}<br/>Private drafts and journals stay in this browser.</p>
    {error && <p role="alert">{error}</p>}
    <div hidden={view!=='history'}>
      <OrderHistory policy={policy} client={collector} onSelect={select}/>
    </div>
    {view==='project' && <ProjectForm key={policy.policyId} policy={policy} onOrder={save}/>}
    {view==='review' && order && order.key===key && order.profile===policy.epoch && <>
      <CheckoutReview key={key} order={order} policy={policy} client={collector}/>
      {order.txHash && <ReceiptPanel key={key+order.txHash} order={order} policy={bytes} validators={validators}
        client={collector} onContinue={()=>setView('history')}/>}
    </>}
  </>
}

function Contributor() {
  const [session,setSession] = useState<KeySession|null>(null)
  return <>
    <KeyManager onSession={setSession}/>
    {session?.role==='musician' && <MusicianReview key={session.publicKey} session={session}/>}
  </>
}

function Examples() {
  return <section className="examples">
    <h2>Historical testnet purchases</h2>
    <p>Two campaigns licensed the same mix on 15 December 2026. Open either record to see how the payment was split.</p>
    {[a,b].map(({purchase,transactionHash},i)=><details key={transactionHash}>
      <summary>
        <div className="insert" aria-hidden="true"><Engraving cut={i}/></div>
        <div><strong>Campaign {i?'B':'A'}</strong><span>Drums / Bass / Keys</span></div>
        <b>{formatXlm(totalStroops(purchase.items.map(x=>x.price)))} XLM</b>
      </summary>
      <dl>
        {purchase.items.map(item=><div key={item.slot}>
          <dt>{['Drums','Bass','Keys'][item.slot]} <b>{formatXlm(item.price)} XLM</b></dt>
          <dd><code>{item.payee}</code></dd>
        </div>)}
        <dt>Order</dt><dd><code>{purchase.orderId}</code></dd>
        <dt>Transaction</dt><dd><code>{transactionHash}</code></dd>
      </dl>
    </details>)}
    <p className="note">These read-only examples use team-controlled accounts. To check rights and payments, open the original WAV and independent trust files in the verifier.</p>
  </section>
}

const modes = ['Saved purchases','Contributor keys','Enter live testnet'] as const
export function App(){
  const [mode,setMode] = useState<typeof modes[number]>(modes[0])
  const [trust,setTrust] = useState<Trust>()
  const brand = <><Mark /><strong>StemProof</strong></>
  return <main>
    <header>
      {import.meta.env.STEMPROOF_SITE
        ? <a className="brand" href={homeHref} aria-label="StemProof home">{brand}</a>
        : <div className="brand">{brand}</div>}
      <div className="site-links">
        <span>{mode===modes[2]?'Live testnet':'Local files'}</span>
        {import.meta.env.STEMPROOF_SITE && <a href={homeHref + '#verify'}>Open verifier
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 20 20 4M5 4h15v15"/></svg>
        </a>}
      </div>
    </header>
    <div className="desk">
      <Sleeve cut={modes.indexOf(mode)}/>
      <div className="sheet">
        <nav aria-label="Studio mode">{modes.map(label=><button key={label} aria-pressed={label===mode}
          onClick={()=>setMode(label)}>{label}</button>)}</nav>
        <div key={mode} className="panel">
          {mode===modes[0]?<Examples/>:mode===modes[1]?<Contributor/>:
            trust?<Workspace trust={trust} close={()=>setTrust(undefined)}/>:<TrustFiles onOpen={setTrust}/>}
        </div>
      </div>
    </div>
  </main>
}

