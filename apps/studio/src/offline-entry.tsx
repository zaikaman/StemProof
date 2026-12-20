import { createRoot } from 'react-dom/client'
import { applyStoredTheme, AppShell, IconLayers } from '@stemproof/ui'
import { initSync } from '@stemproof/generated/stemproof.js'
import { loadWasmModule } from '@stemproof/wasm-source'
import { RecutPanel } from './recut/RecutPanel'
import { useState } from 'react'
import Arrangement from './Arrangement'
import './style.css'

applyStoredTheme()

function OfflineStudio() {
  const [mix, open] = useState(false)
  return (
    <AppShell
      className="studio-app"
      headerLeft={<h1 className="fc-topbar-title">Offline studio</h1>}
      headerRight={<span className="mode-pill">Local files only</span>}
      groups={[
        { title: 'Studio', items: [{ id: 'recut', label: 'Recut', icon: <IconLayers />, active: !mix, onClick: () => open(false) }, { id: 'arrange', label: 'Multitrack Studio', icon: <IconLayers />, active: mix, onClick: () => open(true) }] },
      ]}
    >
      <main className="fc-frame">
        {!mix && <button style={{alignSelf:"flex-start", margin:"16px var(--studio-gutter) 0"}} className="fc-btn fc-btn-secondary fc-btn-sm" onClick={() => open(true)}>Multitrack Studio</button>}
        <div hidden={mix}><RecutPanel active={!mix} /></div>
        <div hidden={!mix} className="sg"><Arrangement active={mix} onBack={() => open(false)} /></div>
      </main>
    </AppShell>
  )
}

const root = document.getElementById('root')!
loadWasmModule()
  .then((module) => {
    initSync({ module })
    createRoot(root).render(<OfflineStudio />)
  })
  .catch(() => {
    root.textContent = 'Cannot start the local verifier. Open a complete copy of the offline studio.'
  })
