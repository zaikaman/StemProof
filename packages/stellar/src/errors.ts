const reasons = {
  WalletRefused: 'The wallet did not approve this request.',
  WalletChanged: 'Wallet account or network changed. Reconnect and review again.',
  SimulationFailed: 'Simulation failed. Nothing was sent.',
  Unauthorized: 'Unauthorized payer or unexpected authorization.',
  InvalidItems: 'Check the three signed items and their destinations.',
  Expired: 'An acceptance deadline or approval window has expired.',
  PriceTooLow: 'The payment is below the signed minimum.',
  PermissionExceeded: 'The selected permissions exceed the standing grant.',
  NotYetValid: 'A standing grant has not started yet.',
  InvalidGrant: 'A musician signature is invalid.',
  AlreadySettled: 'This order is already settled. Recover the original receipt.',
  OrderConflict: 'This order ID is bound to a different digest.',
  TransferFailed: 'A transfer cannot be completed. Check destination reserves.',
  UnknownOutcome: 'The submission outcome is unknown. Reconcile before retrying.',
  UntrustedNetwork: 'Testnet deployment or current ledger could not be confirmed.',
  RestoreRequired: 'Ledger restoration is required. No extra operation was authorized.',
  InsufficientFunds: 'Insufficient funds after reserves, liabilities and network fees.',
  ChangedTransaction: 'The transaction does not match the reviewed checkout.',
} as const

export interface WalletNetworkInfo {
  network: string
  networkPassphrase: string
  isTestnet: boolean
  label: string
}

export type SendTxStatus =
  | 'PENDING'
  | 'DUPLICATE'
  | 'TRY_AGAIN_LATER'
  | 'ERROR'
  | 'WRONG_HASH'
  | 'TRANSPORT_ERROR'
  | 'INVALID_RESPONSE'

export interface CheckoutErrorDetails {
  network?: WalletNetworkInfo
  rpcStatus?: SendTxStatus
  returnedHash?: string
}

export class CheckoutError extends Error {
  readonly code: keyof typeof reasons
  readonly details?: CheckoutErrorDetails
  constructor(code: keyof typeof reasons, details?: CheckoutErrorDetails) {
    super(code + ': ' + reasons[code])
    this.code = code
    if (details) this.details = details
  }
}

// Classify only the leading host diagnostic. Nested logs can contain unrelated errors.
export function simulationError(message: string) {
  const codes = ['Unauthorized','InvalidItems','Expired','InvalidGrant',
    'AlreadySettled','OrderConflict','TransferFailed','PriceTooLow','PermissionExceeded','NotYetValid'] as const
  const match = /^(?:HostError:\s*)?Error\(Contract, #([1-9]|10)\)/.exec(message)
  if (match) return new CheckoutError(codes[Number(match[1])-1]!)
  if (/^(?:HostError:\s*)?Error\(Auth,/.test(message)) return new CheckoutError('Unauthorized')
  return new CheckoutError('SimulationFailed')
}
