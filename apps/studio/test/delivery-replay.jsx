// Browser-only replay entry. No historical private keys are needed or included.
import '../src/style.css'
import '../src/arrangement.css'
import { LicenseScreen, DeliveryProgress } from '../src/catalog/LicenseScreen'
import { WalletProvider } from '../src/wallet/WalletContext'
import '../src/catalog/catalog.css'
import '../src/workspace/workspace.css'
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
  if (location.search === '?studioDelivery' || location.search === '?pendingReceipt') {
    const renderLicense = (props, content) => root.render(
      createElement(WalletProvider, null,
        createElement('main', {className: 'fc-frame sg'}, createElement(LicenseScreen, props, content))))
    const { collect } = await import('../src/catalog/arrangement')
    const { db } = await import('../src/catalog/mixRecovery')
    const { MixDownloads } = await import('../src/catalog/MixLicense')
    const { licenseOrderDigest, arrangementEditionDigest } = await import('@stemproof/generated/stemproof.js')
    const manifest = await json('receipts/arrangement/manifest.json')
    const { purchase, privateTerms, edition } = manifest
    const policy = await bytes('fixtures/receipts/arrangement/policy.json')
    const catalog = await (await fetch('/api/v3/history/stems?checkout=1')).json()
    const recordings = purchase.items.map(item => catalog.find(s => s.grantSignature === item.grantSignature))
    await Promise.all(recordings.map(async row => {
      const response = await fetch('/api/v3/history/stems/' + row.id + '/preview')
      if (!response.ok) throw Error('Historical preview unavailable')
      await response.arrayBuffer()
    }))
    const saved = {
      artists: recordings.map(r => r.artistName),
      titles: recordings.map(r => r.title),
      account: purchase.payer, state: 'settled', created: Date.now(),
      txHash: edition.transactionHash, digest: hex(licenseOrderDigest(enc(purchase))),
      order: { purchase, privateTerms, profile: JSON.parse(new TextDecoder().decode(policy)).epoch },
      setup: { policy, validators: await bytes('fixtures/trust/validators.toml') },
      recipe: Uint8Array.fromHex(edition.recipe), ids: recordings.map(r => r.id),
      proof: location.search === '?pendingReceipt' ? undefined : await bytes('fixtures/receipts/arrangement/proof.json'),
      brief: await json('receipts/arrangement/brief.json'),
    }
    await db.orders.put(saved)
    // Replay only the captured signature. Changed editions have no signing key here.
    const signer = Keypair.random()
    const wallet = {
      account: purchase.payer,
      async signMessage(message) { return hex(signer.signMessage(encText(message))) },
      async signApproval(action, digest) {
        if (action !== 'sign edition' || digest !== hex(arrangementEditionDigest(enc(manifest)))) throw Error('Edition changed')
        return edition.signature
      },
    }
    const root = createRoot(document.body)
    const resume = async () => {
      let step = 'receipt'
      function showProgress(message, error, nextCheck) {
        renderLicense(
          {stage: 'preparing', message, error, nextCheck, busy: !error, canPause: step === 'receipt', back: () => history.back()},
          createElement(DeliveryProgress, {order: saved, busy: !error, step, resume}))
      }
      try {
        const files = await collect(saved, wallet, (message, next, deadline) => {
          step = next
          showProgress(message, undefined, deadline)
        })
        renderLicense(
          {stage: 'delivery', back: () => history.back()},
          createElement(MixDownloads, {files, label: saved.brief.label}))
      } catch (error) {
        showProgress('', String(error))
      }
    }
    return resume()
  }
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
    mix: decodeArrangement(Uint8Array.fromHex(edition.recipe)), created: Date.now(), expires: Date.now() + 3600000,
  }
  let account = purchase.payer
  if (location.search === '?mixedHistory') {
    const { db } = await import('../src/catalog/mixRecovery')
    const { purchase, privateTerms, edition } = await json('receipts/arrangement/manifest.json')
    const brief = await json('receipts/arrangement/brief.json')
    const attempt = await json('receipts/arrangement/attempt.json')
    if (attempt.stage !== 'confirmed' || attempt.txHash !== edition.transactionHash) throw Error('Unexpected receipt')
    const arrangementCatalog = await json('arrangement-catalog.json')
    const matched = purchase.items.map(item => arrangementCatalog.find(s => s.grant.source === item.source))
    const row = { account: purchase.payer, created: Date.now(), order: { purchase, privateTerms },
      ids: purchase.items.map(item => item.source), brief }
    await db.orders.add({ ...row, state: 'settled', txHash: attempt.txHash,
      artists: matched.map(s => s.artistName),
      titles: matched.map(s => s.title),
      proof: await bytes('fixtures/receipts/arrangement/proof.json') })
    // Exercise the two unsettled states with distinct local references in this isolated browser.
    await db.orders.bulkAdd(['pending', 'failed'].map(state => ({
      ...row, state, brief: { ...brief, label: brief.label + ' ' + state },
      txHash: hex(crypto.getRandomValues(new Uint8Array(32))),
    })))
    account = purchase.payer
  } else await orders.put(entry)
  const session = Keypair.random()
  const wallet = {
    account,
    async signMessage(message) {
      return hex(session.signMessage(encText(message)))
    },
    async signApproval(action, hash) {
      if (action !== 'sign edition' || hash !== hex(editionDigest(enc(manifest)))) throw Error('Edition changed')
      return edition.signature
    },
  }
  const root = createRoot(document.body)
  if (location.hash === '#studio') {
    // Historical delivery review with the original signed edition and a disposable link owner.
    wallet.account = session.publicKey()
    entry.account = wallet.account
    const { activate, newProject, saveVersion } = await import('../src/workspace/store')
    const { ReviewShareModal } = await import('../src/workspace/ReviewShareModal')
    const project = newProject(entry.brief.label, {
      stemIds: stems.map(s => s.id), arrangement: entry.mix, clientName: '', campaignName: entry.brief.label,
      validFrom: '', validUntil: '', recutsAllowed: true,
    })
    await activate(project)
    const alternate = structuredClone(project)
    alternate.arrangement.tracks[1].gainQ16 /= 2
    if (location.search === '?versionPages') {
      for (let i = 1; i <= 6; i++) await saveVersion(alternate, 'Early take ' + i)
    }
    await saveVersion(alternate, 'Soft bass')
    await saveVersion(project, 'Full mix')
    document.body.className = 'fc-frame sg'
    const close = () => root.render(createElement('button', { onClick: share }, 'Share review'))
    const share = () => root.render(createElement(ReviewShareModal, { project, catalog, wallet, orders: [entry], close }))
    document.body.dataset.owner = wallet.account
    close()
  } else if (location.hash === '#library') {
    const { default: Library } = await import('../src/workspace/PurchasedLibrary')
    document.body.className = 'fc-frame sg'
    root.render(createElement(WalletProvider, null, createElement(Library, { account, backups: false })))
  } else root.render(createElement(Delivery, { entry, wallet }))
}
const encText = text => new TextEncoder().encode(text)
replay().catch(error => { document.body.textContent = String(error) })
