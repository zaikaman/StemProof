import { useRef, useState } from 'react'
import type { PayoutWallet } from '@stemproof/stellar'
import type { ReviewLink } from '@stemproof/ui'
import { collect, purchaseMix, type Delivery, type DeliveryStep, type Saved } from './arrangement'

export function useOrderDelivery(
  wallet: PayoutWallet | undefined,
  setPanel: (panel: 'preparing' | 'delivery') => void,
  status: (message: string) => void,
  clearPassword: () => void,
  unlock?: (label: string) => Promise<string>,
) {
  const [handoff, setHandoff] = useState<ReviewLink>()
  const [step, setStep] = useState<DeliveryStep>('receipt')
  const [nextCheck, setNextCheck] = useState<number>()
  const deliveryTask = useRef<AbortController | null>(null)
  const [processing, setProcessing] = useState<Saved>()
  const [delivery, deliver] = useState<{ account: string; label: string; master: Delivery; files: Delivery }>()

  async function checkout(...args: Parameters<typeof purchaseMix>) {
    const order = await purchaseMix(...args)
    clearPassword()
    status('Checking payment. Keep this browser for recovery.')
    await exportOrder(order)
  }

  async function exportOrder(order: Saved) {
    if (!wallet) throw Error('Connect the paying wallet to recover this order.')
    const task = new AbortController()
    deliveryTask.current = task
    setProcessing(order)
    setPanel('preparing')
    setStep('receipt')
    try {
      const files = await collect(order, wallet, (message, next, deadline) => {
        task.signal.throwIfAborted()
        setNextCheck(deadline)
        status(message)
        setStep(next)
      }, task.signal, unlock)
      if (task.signal.aborted) return
      setHandoff(undefined)
      deliver({ account: order.account, label: order.brief.label, master: files, files })
      setPanel('delivery')
    } catch (error) {
      if (!task.signal.aborted) throw error
    } finally {
      setNextCheck(undefined)
      deliveryTask.current = null
    }
  }

  return {
    checkout, exportOrder, deliveryTask, processing, setProcessing, delivery, deliver,
    handoff, setHandoff, step, nextCheck,
  }
}
