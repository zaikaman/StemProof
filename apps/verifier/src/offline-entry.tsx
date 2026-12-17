import { createRoot } from 'react-dom/client'
import './style.css'
import { applyStoredTheme } from '@stemproof/ui'
import { loadWasmModule } from '@stemproof/wasm-source'
import { Review } from './Review'

try {
  document.documentElement.classList.toggle('still', localStorage.getItem('sp-still') === 'true')
} catch {
  /* Private browsing */
}
applyStoredTheme()

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<Review brief={false} />)

setTimeout(() => {
  void loadWasmModule().catch(() => {})
}, 0)
