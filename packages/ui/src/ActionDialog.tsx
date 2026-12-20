import type { ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'

type Props = {
  label: string
  icon?: ReactNode
  title?: string
  description: string
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  wide?: boolean
}

export function ActionDialog({ label, icon, title, description, children, wide, disabled, ...controls }: Props) {
  return (
    <Dialog.Root {...controls}>
      <Dialog.Trigger disabled={disabled} className="fc-btn fc-btn-secondary fc-btn-sm">
        {icon}
        {label}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className={'inspector action-dialog' + (wide ? ' inspector-wide' : '')}>
          <div className="sp-modal-head">
            <div>
              <Dialog.Title>{title ?? label}</Dialog.Title>
              <Dialog.Description>{description}</Dialog.Description>
            </div>
            <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
