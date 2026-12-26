// Isolate the production Studio dialog with a historical, one-payment Testnet
// opening. No spending credentials, network access or live payments in CI.
import { createRoot } from 'react-dom/client'
import '../../apps/studio/src/style.css'
import { ComplianceExport } from '../../apps/studio/src/catalog/Delivery'
import { initSync } from '../../generated/stemproof.js'
import type { Input } from '../../circuits/private-terms/prove'

export function mount(wasm: Uint8Array, receipt: Uint8Array, input: Input) {
  initSync({ module: wasm })
  createRoot(document.getElementById('root')!).render(
    <ComplianceExport brief={input.brief} order={input.order} input={() => input} receipt={receipt} />,
  )
}
