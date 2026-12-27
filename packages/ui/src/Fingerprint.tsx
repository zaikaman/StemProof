import * as Dialog from '@radix-ui/react-dialog'
import { useLayoutEffect, useRef, useState } from 'react'

interface Props {
  label: string
  value: string
}

export function Fingerprint({ label, value }: Props) {
  const [message, announce] = useState('')
  const [open, setOpen] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    // A parent dialog may still own Radix's document listener just after
    // this portal opens. Consume Escape only inside the focused inspector.
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented ||
          !(event.target instanceof Node) || !content.current?.contains(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [open])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      announce('Copied.')
    } catch {
      announce('Copy unavailable. Select the full value and copy it manually.')
    }
  }
  return <Dialog.Root open={open} onOpenChange={next => { announce(''); setOpen(next) }}>
    <Dialog.Trigger className="fingerprint numeric" aria-label={label} title={label}>
      {value.length > 20 ? value.slice(0, 8) + '…' + value.slice(-8) : value}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="scrim"/>
      <Dialog.Content ref={content} className="inspector">
        <Dialog.Title>{label}</Dialog.Title>
        <Dialog.Description>Compare the full value before relying on a match.</Dialog.Description>
        <code dir="ltr">{value}</code>
        <div className="flex gap-3">
          <button type="button" className="solid" onClick={copy}>Copy</button>
          <Dialog.Close asChild>
            <button type="button" className="fc-btn fc-btn-secondary">Close</button>
          </Dialog.Close>
        </div>
        <div role="status">{message}</div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
