import { createContext, useState, type ReactNode } from 'react'
import type { Session } from '../audio/arrange'
import type { Cloud } from '../workspace/cloudFiles'
import type { Option, Specs } from './selection'

type State = {
  prompt: string
  guest: string
  availability?: 'enabled' | 'disabled' | undefined
  specs?: Specs | undefined
  date: string
  options: Option[]
  selected?: { option: Option; session: Session; wav: Blob } | undefined
  position: number
}
type Send = Cloud['supervisor'] | undefined
type AgentPay = Cloud['agentPay'] | undefined
export const Context = createContext<{
  scope?: string
  state: State
  patch: (p: Partial<State>) => void
  send: Send
  agentPay?: AgentPay
} | null>(null)

export function SupervisorProvider({ children, send, agentPay, scope }: { scope: string; children: ReactNode; send: Send; agentPay?: AgentPay }) {
  const [state, set] = useState<State>({ prompt: '', guest: '', date: '', options: [], position: 0 })
  return (
    <Context.Provider value={{ scope, state, send, agentPay, patch: (p) => set((s) => ({ ...s, ...p })) }}>
      {children}
    </Context.Provider>
  )
}
