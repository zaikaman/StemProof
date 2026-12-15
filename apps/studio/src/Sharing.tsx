import { AccountBoundary } from './AccountBoundary'
import deployment from '../../../fixtures/trust/deployment.json'
import { createContext, useEffect, lazy, Suspense, useState, type ReactNode } from 'react'
import { ShareContext, type Share } from './shareContext'
import { Dialog } from '@stemproof/ui'
import { isWebOrigin } from './webOrigin'
export const Collaboration = createContext(false)

export function useCollaboration(provided?: boolean) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (provided !== undefined || !isWebOrigin()) return
    const controller = new AbortController()
    void fetch('/api/v1/capabilities', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) return
        const info = await response.json()
        if (
          !controller.signal.aborted &&
          info?.collaboration === true &&
          info.network === 'testnet' &&
          info.profile === deployment.profile &&
          info.checkout === deployment.checkout
        )
          setAvailable(true)
      })
      .catch(() => {
        /* Local work remains available during an outage. */
      })
    return () => controller.abort()
  }, [provided])
  return provided ?? available
}

const Send = lazy(() => import('./Team').then((m) => ({ default: m.Send })))
export function Sharing({
  children,
  collaboration,
}: {
  children: ReactNode
  collaboration?: boolean | undefined
}) {
  const available = useCollaboration(collaboration)
  const [file, open] = useState<Share>()
  return (
    <ShareContext.Provider value={available ? open : null}>
      <Collaboration.Provider value={available}>
        {children}
        <Dialog.Root
          open={!!file}
          onOpenChange={(v) => {
            if (!v) open(undefined)
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="scrim" />
            <Dialog.Content className="inspector share-inspector">
              <Dialog.Title>Share {file?.kind}</Dialog.Title>
              <Dialog.Description>
                Verify the recipient’s encryption fingerprint over a separate channel first.
              </Dialog.Description>
              {file && (
                <Suspense fallback={<p>Opening team…</p>}>
                  {collaboration === undefined ? (
                    <AccountBoundary>
                      <Send file={file} />
                    </AccountBoundary>
                  ) : (
                    <Send file={file} />
                  )}
                </Suspense>
              )}
              <Dialog.Close className="fc-btn fc-btn-secondary mt-3">Close</Dialog.Close>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </Collaboration.Provider>
    </ShareContext.Provider>
  )
}
