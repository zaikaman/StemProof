import { AccountBoundary } from './AccountBoundary'
import { TESTNET_IDENTITY as deployment } from '../../../packages/stellar/src/identity'
import { createContext, useEffect, lazy, Suspense, useState, type ReactNode } from 'react'
import { ShareContext, type Share } from './shareContext'
import { Dialog, ListRowsSkeleton } from '@stemproof/ui'
import { isWebOrigin } from './webOrigin'
export const Collaboration = createContext(false)

export function useCollaboration(provided?: boolean) {
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (provided !== undefined || !isWebOrigin()) return
    const refresh = () => retry(n => n + 1)
    window.addEventListener('retry-workspace', refresh)
    window.addEventListener('online', refresh)
    return () => {
      window.removeEventListener('retry-workspace', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [provided])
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
          info.profile === deployment.epoch &&
          info.checkout === deployment.checkout
        )
          setAvailable(true)
      })
      .catch(() => {
        /* Local work remains available during an outage. */
      })
      .finally(() => {
        if (!controller.signal.aborted) window.dispatchEvent(new Event('workspace-checked'))
      })
    return () => controller.abort()
  }, [provided, attempt])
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
                <Suspense fallback={<ListRowsSkeleton rows={2} compact thumb={false} label="Opening team…" />}>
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
