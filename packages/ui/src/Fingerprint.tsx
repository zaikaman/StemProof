import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'

interface Props {
  label: string
  value: string
}

export function Fingerprint({ label, value }: Props) {
  const [message, announce] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      announce('Copied.')
    } catch {
      announce('Copy unavailable. Select the full value and copy it manually.')
    }
  }
  return <Dialog.Root onOpenChange={() => announce('')}>
    <Dialog.Trigger className="fingerprint numeric" aria-label={label} title={label}>
      {value.length > 20 ? value.slice(0, 8) + '…' + value.slice(-8) : value}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="scrim"/>
      <Dialog.Content className="inspector">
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
