declare module '@stemproof/studio-host' {
  import type { ComponentType } from 'react'
  export const loadComparison:
    | null
    | ((
        signal: AbortSignal,
      ) => Promise<Record<'wav-a' | 'wav-b' | 'brief' | 'alternate' | 'policy' | 'validators', File>>)
  export const WalletProvider: ComponentType<{ children: import('react').ReactNode }>
  export const Sharing: ComponentType<{ children: import('react').ReactNode }>
  export const ShareContext: import('react').Context<
    null | ((file: { kind: 'brief'; read: () => Uint8Array }) => void)
  >
  export const StudioHost: ComponentType | null
  export const TopbarControls: ComponentType<{ onPending: (count: number) => void }> | null
}
