// Browser-only replay entry. No historical private keys are needed or included.
import '../src/style.css'
import '../src/catalog/catalog.css'
import { createRoot } from 'react-dom/client'
import { createElement } from 'react'
import { initSync, review, validateOrder, editionDigest } from '@stemproof/generated/stemproof.js'
import { appliedAttempt, Keypair } from '@stemproof/stellar'
import { audio, enc, hex, list } from '../src/catalog/api'
import { decodeArrangement } from '../src/timeline/recipe'
import { Delivery } from '../src/catalog/Delivery'
import { orders } from '../src/catalog/payment'

async function replay() {
  const bytes = async path => new Uint8Array(await (await fetch('/' + path)).arrayBuffer())
  const json = async path => (await fetch('/fixtures/' + path)).json()
  initSync({ module: await bytes('generated/stemproof_bg.wasm') })
  const catalog = await list()

  const policy = await bytes('fixtures/trust/policy.json')
  const validators = await bytes('fixtures/trust/validators.toml')
  const { manifest } = JSON.parse(review(await bytes('fixtures/masters/a.wav'), undefined,
    await bytes('fixtures/briefs/a.json'), policy, validators))
  const { purchase, privateTerms, edition } = manifest
  const stems = purchase.items.map(item => catalog.find(s => s.grantSignature === item.grantSignature))
  await Promise.all(stems.map(audio))
  const order = { purchase, privateTerms, profile: (await json('trust/policy.json')).epoch }
  const digest = validateOrder(enc(order), policy)
  const txHash = edition.transactionHash
  const attempt = appliedAttempt(order, { ...await json('receipts/a/capture.json'), txHash, feeBump: false }, digest)
  const entry = {
    attempt, order, stems, txHash, digest, account: purchase.payer, setup: { policy, validators },
    proof: await bytes('fixtures/receipts/a/proof.json'), brief: await json('briefs/a.json'),
    mix: decodeArrangement(Uint8Array.fromHex(edition.recipe)), created: Date.now(),
  }
  await orders.put(entry)
  const session = Keypair.random()
  const wallet = {
    account: purchase.payer,
    async signMessage(message) {
      return hex(session.signMessage(encText(message)))
    },
    async signApproval(action, hash) {
      if (action !== 'sign edition' || hash !== hex(editionDigest(enc(manifest)))) throw Error('Edition changed')
      return edition.signature
    },
  }
  const root = createRoot(document.body)
  if (location.hash === '#library') {
    const { StudioWorkspace } = await import('../src/StudioWorkspace')
    const { WalletProvider } = await import('../src/wallet/WalletContext')
    document.body.className = 'fc-frame sg'
    const render = () => root.render(createElement(WalletProvider, null,
      createElement(StudioWorkspace, { wallet, view: location.hash.slice(1) })))
    window.addEventListener('hashchange', render)
    render()
  } else root.render(createElement(Delivery, { entry, wallet }))
}
const encText = text => new TextEncoder().encode(text)
replay().catch(error => { document.body.textContent = String(error) })
