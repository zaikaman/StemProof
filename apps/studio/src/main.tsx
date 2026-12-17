import { AccountBoundary } from './AccountBoundary'
import { createRoot } from 'react-dom/client'
import { applyStoredTheme } from '@stemproof/ui'
import './style.css'
import { App } from './App'
import { initSync } from '@stemproof/generated/stemproof.js'
import wasm from '@stemproof/generated/stemproof_bg.wasm?url&inline'

applyStoredTheme()
const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
try {
  const module = Uint8Array.from(atob(wasm.slice(wasm.indexOf(',') + 1)), c => c.charCodeAt(0))
  initSync({module})
  createRoot(root).render(<AccountBoundary inline><App/></AccountBoundary>)
} catch {
  root.textContent = 'Could not initialize the local verifier. Reopen a complete studio build.'
}
