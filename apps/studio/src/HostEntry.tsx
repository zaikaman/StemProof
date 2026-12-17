import { useEffect, useState } from 'react'
import { AccountBoundary, useAccount } from './AccountBoundary'
import { initSync } from '@stemproof/generated/stemproof.js'
import wasm from '@stemproof/generated/stemproof_bg.wasm?url&inline'
import './studio.css'
import { Collaboration, useCollaboration } from './Sharing'
import { App } from './App'
import { WalletProvider, WalletTopbarButton } from './wallet/WalletContext'
import { AccountMenu } from './AccountMenu'
import { isLiveSite } from './webOrigin'

let wasmReady = false

function ensureStudioWasm(): boolean {
  if (wasmReady) return true
  try {
    const module = Uint8Array.from(atob(wasm.slice(wasm.indexOf(',') + 1)), (c) => c.charCodeAt(0))
    initSync({ module })
    wasmReady = true
    return true
  } catch {
    return false
  }
}

export function StudioHost() {
  const available = useCollaboration()
  const [ready] = useState(ensureStudioWasm)
  if (!ready) {
    return (
      <div className="p-6">
        <p role="alert" className="sp-alert sp-alert-fail">
          Could not initialize the local verifier. Reopen a complete studio build.
        </p>
      </div>
    )
  }
  return (
    <AccountBoundary inline>
      <App collaboration={available} homeTarget="#home" verifyTarget="#verify" />
    </AccountBoundary>
  )
}

type Counts = { onPending: (count: number) => void }

function InvitationCount({ onPending }: Counts) {
  const count = useAccount().invitations.length
  useEffect(() => onPending(count), [count, onPending])
  return null
}

export function TopbarControls({ onPending }: Counts) {
  const available = useCollaboration()
  if (!isLiveSite()) return null
  return (
    <AccountBoundary inline>
      <InvitationCount onPending={onPending} />
      <Collaboration.Provider value={available}>
        <WalletProvider>
          <WalletTopbarButton />
          <AccountMenu />
        </WalletProvider>
      </Collaboration.Provider>
    </AccountBoundary>
  )
}

export { loadComparison } from './demo/Fixtures'
export { Sharing } from './Sharing'
export { ShareContext } from './shareContext'
