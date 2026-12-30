declare module '@stemproof/studio-host' {
  import type { ComponentType } from 'react'
  export const loadComparison:
    | null
    | ((
        signal: AbortSignal,
      ) => Promise<Record<'wav-a' | 'wav-b' | 'brief' | 'alternate' | 'recut' | 'stripped' | 'policy' | 'validators', File>>)
  export const StudioHost: ComponentType | null
}

declare module '@stemproof/demo-fixtures' {
  export type ComparisonCore = Record<'wav-a' | 'wav-b' | 'brief' | 'alternate' | 'policy' | 'validators', File>
  export type ComparisonExtras = Record<'recut' | 'stripped', File>
  export type LiveCheckStage =
    | 'creating-key'
    | 'funding'
    | 'simulating'
    | 'signing'
    | 'broadcasting'
    | 'confirming'
  export interface LiveCheckTransfer {
    slot: number
    label: string
    payee: string
    price: string
    created: boolean
  }
  export interface LiveCheckResult {
    txHash: string
    ledger: number
    payer: string
    checkout: string
    orderId: string
    orderDigest: string
    feeStroops: string
    totalStroops: string
    confirmedAt: string
    explorerUrl: string
    contractUrl: string
    transfers: LiveCheckTransfer[]
  }
  export interface LiveCheckOptions {
    onProgress?: (stage: LiveCheckStage) => void
    signal?: AbortSignal
  }
  export const loadComparison: null | ((signal: AbortSignal) => Promise<ComparisonCore & ComparisonExtras>)
  export const loadComparisonCore: null | ((signal: AbortSignal) => Promise<ComparisonCore>)
  export const loadScenarioExtras: null | ((signal: AbortSignal) => Promise<ComparisonExtras>)
  export const runLiveTestnetCheck: null | ((options?: LiveCheckOptions) => Promise<LiveCheckResult>)
}
