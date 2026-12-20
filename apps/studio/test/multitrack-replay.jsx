// Exercise the real handoff controls with the archived purchase and a disposable
// uploader. The service must refuse publication for this unrelated wallet.
import '../src/style.css'
import '../src/arrangement.css'
import '../src/catalog/catalog.css'
import { createRoot } from 'react-dom/client'
import { createElement, useState } from 'react'
import { Keypair } from '@stemproof/stellar'
import { initSync, verifiedDelivery } from '@stemproof/generated/stemproof.js'
import { createReviewLink, hex } from '../src/catalog/api'
import { MixDownloads } from '../src/catalog/MixLicense'

async function open() {
  const read = async (path) => new Uint8Array(await (await fetch('/' + path)).arrayBuffer())
  initSync({ module: await read('generated/stemproof_bg.wasm') })
  const wav = await read('master.wav'),
    backup = await read('master.stpf')
  const brief = await read('brief.json'),
    policy = await read('policy.json'),
    validators = await read('validators.toml')
  const details = JSON.parse(verifiedDelivery(wav, backup, brief, policy, validators))
  const recipe = Uint8Array.fromHex(details.recipe)
  const files = {
    ...details,
    wav,
    backup,
    brief,
    policy,
    validators,
    recipeHex: details.recipe,
    recordings: recipe[6],
    frames: new DataView(recipe.buffer).getUint32(2),
    edition: details.txHash.slice(0, 12),
  }
  const label = JSON.parse(new TextDecoder().decode(brief)).label
  const key = Keypair.random()
  const wallet = {
    account: key.publicKey(),
    async signMessage(message) {
      return hex(key.signMessage(new TextEncoder().encode(message)))
    },
  }
  function Replay() {
    const [error, report] = useState('')
    return createElement(
      'section',
      { className: 'inspector inspector-wide ar-dialog' },
      createElement(
        'div',
        { className: 'ar-panel' },
        createElement('h3', null, label),
        createElement(MixDownloads, {
          files,
          label,
          publish: (input) => createReviewLink(wallet, input).catch((e) => report(e.message)),
        }),
      ),
      error && createElement('p', { role: 'alert' }, error),
    )
  }
  createRoot(document.body).render(createElement(Replay))
}
open().catch((e) => {
  document.body.textContent = e.code ?? String(e)
})
