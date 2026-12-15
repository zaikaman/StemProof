export const changes = {
  shorter: 'Six-second cut',
  campaign: 'Correct the campaign or recipient',
  evidence: 'Supply matching evidence',
  mix: 'Revise the mix',
}
export type Change = keyof typeof changes
export type DeliveryFile = {
  scope?: import('./managedTrust').Scope
  file: File
  kind: 'private' | 'listening' | 'backup'
  edition: string
  parent: string | null
  producer: string
  client: string
  project: string
  expires: string
  request: (change: Change) => Promise<void>
}

// Same-tab transfer only. Never put decrypted audio or credentials in a URL.
let pending: DeliveryFile | undefined
export function reviewDelivery(delivery: DeliveryFile) {
  pending = delivery
  location.hash = '#verify'
  setTimeout(() => {
    if (pending === delivery) pending = undefined
  }, 30000)
}
export function takeDelivery() {
  const delivery = pending
  pending = undefined
  return delivery
}
