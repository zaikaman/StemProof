import { createContext, useState, type ReactNode } from 'react'
import type { Session } from '../audio/arrange'
import type { Cloud } from '../workspace/cloudFiles'
import type { Option, Specs } from './selection'

type State = {
  open: boolean
  prompt: string
  guest: string
  specs?: Specs | undefined
  date: string
  options: Option[]
  selected?: { option: Option; session: Session; wav: Blob } | undefined
  position: number
}
type Send = Cloud['supervisor'] | undefined
export const Context = createContext<{
  state: State
  patch: (p: Partial<State>) => void
  send: Send
} | null>(null)

export function SupervisorProvider({ children, send }: { children: ReactNode; send: Send }) {
  const [state, set] = useState<State>({ open: false, prompt: '', guest: '', date: '', options: [], position: 0 })
  return (
    <Context.Provider value={{ state, send, patch: (p) => set((s) => ({ ...s, ...p })) }}>
      {children}
    </Context.Provider>
  )
}
