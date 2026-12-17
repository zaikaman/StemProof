import { createRoot } from 'react-dom/client'
import { applyStoredTheme } from '@stemproof/ui'
import './style.css'
import { App } from './App'
import { initSync } from '@stemproof/generated/stemproof.js'
import { loadWasmModule } from '@stemproof/wasm-source'

applyStoredTheme()
const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
loadWasmModule()
  .then((module) => {
    initSync({ module })
    createRoot(root).render(<App />)
  })
  .catch(() => {
    root.textContent = 'Could not initialize the local verifier. Reopen a complete studio build.'
  })
