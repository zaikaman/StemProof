export type PurchaseFileKind = 'private' | 'listening' | 'backup' | 'brief' | 'review-kit'

export function purchaseReference(txHash: string) {
  const clean = typeof txHash === 'string' ? txHash.replace(/[^0-9a-f]/gi, '').toLowerCase() : ''
  return 'stemproof-' + (clean.slice(0, 12) || 'purchase')
}

export function purchaseFileName(
  txHash: string,
  kind: PurchaseFileKind,
  options?: { recut?: boolean; digest?: string },
) {
  const base = purchaseReference(txHash)
  const recut = options?.recut
  const digest = options?.digest?.replace(/[^0-9a-f]/gi, '').toLowerCase().slice(0, 8)
  const prefix = recut ? base + '-recut' + (digest ? '-' + digest : '') : base
  switch (kind) {
    case 'private':
      return prefix + (recut ? '-private.wav' : '-licensed.wav')
    case 'listening':
      return prefix + '-listening.wav'
    case 'backup':
      return prefix + '-evidence.stpf'
    case 'brief':
      return base + '-brief.json'
    case 'review-kit':
      return base + '-review-kit.spteam'
  }
}
