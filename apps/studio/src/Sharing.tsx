import { lazy, Suspense, useState, type ReactNode } from 'react'
import { ShareContext, type Share } from './shareContext'
import { Dialog } from '@stemproof/ui'
const Send = lazy(() => import('./Team').then((m) => ({ default: m.Send })))
export function Sharing({ children }: { children: ReactNode }) {
  const [file, open] = useState<Share>()
  return (
    <ShareContext.Provider value={location.protocol === 'https:' ? open : null}>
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
                <Send file={file} />
              </Suspense>
            )}
            <Dialog.Close className="fc-btn fc-btn-secondary mt-3">Close</Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </ShareContext.Provider>
  )
}
