import { useEffect, useState } from 'react'
import { initSync } from '@stemproof/generated/stemproof.js'
import { WorkspaceShellSkeleton } from '@stemproof/ui'
import { loadWasmModule } from '@stemproof/wasm-source'
import './studio.css'
import { App } from './App'

let wasmReady = false
let wasmInitPromise: Promise<boolean> | undefined

export function ensureStudioWasm(): Promise<boolean> {
  if (wasmReady) return Promise.resolve(true)
  if (!wasmInitPromise) {
    wasmInitPromise = loadWasmModule()
      .then((module) => {
        initSync({ module })
        wasmReady = true
        return true
      })
      .catch(() => {
        wasmInitPromise = undefined
        return false
      })
  }
  return wasmInitPromise
}

export function StudioHost() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(() => (wasmReady ? 'ready' : 'loading'))
  useEffect(() => {
    if (wasmReady) {
      setStatus('ready')
      return
    }
    let active = true
    void ensureStudioWasm().then((ok) => {
      if (active) setStatus(ok ? 'ready' : 'failed')
    })
    return () => {
      active = false
    }
  }, [])
  if (status === 'loading') return <WorkspaceShellSkeleton route="studio" />
  if (status === 'failed') {
    return (
      <div className="p-6">
        <p role="alert" className="sp-alert sp-alert-fail">
          Could not initialize the local verifier. Reopen a complete studio build.
        </p>
      </div>
    )
  }
  return <App />
}
export { loadComparison } from './demo/Fixtures'
