import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { applyStoredTheme, AppShell, IconKey, IconLayers } from '@stemproof/ui'
import { initSync } from '@stemproof/generated/stemproof.js'
import wasm from '@stemproof/generated/stemproof_bg.wasm?url&inline'
import { RecutPanel } from './recut/RecutPanel'
import './style.css'

applyStoredTheme()

function OfflineStudio() {
  return (
    <AppShell
      className="studio-app"
      headerLeft={<h1 className="fc-topbar-title">Offline studio</h1>}
      headerRight={<span className="mode-pill">Local files only</span>}
      groups={[
        { title: 'Studio', items: [{ id: 'recut', label: 'Recut', icon: <IconLayers />, active: true }] },
      ]}
    >
      <main className="fc-frame">
        <RecutPanel active />
      </main>
    </AppShell>
  )
}

const root = document.getElementById('root')!
try {
  initSync({ module: Uint8Array.from(atob(wasm.slice(wasm.indexOf(',') + 1)), (c) => c.charCodeAt(0)) })
  createRoot(root).render(<OfflineStudio />)
} catch {
  root.textContent = 'Cannot start the local verifier. Open a complete copy of the offline studio.'
}
