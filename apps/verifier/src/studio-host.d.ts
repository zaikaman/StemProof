declare module '@stemproof/studio-host' {
  import type { ComponentType } from 'react'
  export const loadComparison:
    | null
    | ((
        signal: AbortSignal,
      ) => Promise<Record<'wav-a' | 'wav-b' | 'brief' | 'alternate' | 'recut' | 'stripped' | 'policy' | 'validators', File>>)
  export const StudioHost: ComponentType | null
}
