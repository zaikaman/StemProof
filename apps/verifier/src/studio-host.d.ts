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
  export const loadComparison: null | ((signal: AbortSignal) => Promise<ComparisonCore & ComparisonExtras>)
  export const loadComparisonCore: null | ((signal: AbortSignal) => Promise<ComparisonCore>)
  export const loadScenarioExtras: null | ((signal: AbortSignal) => Promise<ComparisonExtras>)
}
