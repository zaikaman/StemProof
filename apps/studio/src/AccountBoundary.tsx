import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { PageSkeleton } from '@stemproof/ui'
import { principal, selectPrincipal } from './orders/db'
import { isWebOrigin } from './webOrigin'

export type Invitation = {
  id: string
  workspace: string
  project: string | null
  role: string
  part: string | null
  inviter: string
  expires: string
}

export interface AccountInfo {
  invitations: Invitation[]
  invitationState: 'loading' | 'ready' | 'error'
  removeInvitation: (id: string) => void
  refreshInvitations: () => Promise<void>
  id: string
  email: string
  guest: boolean
  instrument: string | null
  spacesCount: number
  checked: boolean
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const defaultAccount: AccountInfo = {
  invitations: [],
  invitationState: 'loading',
  removeInvitation: () => {},
  refreshInvitations: async () => {},
  id: '',
  email: '',
  guest: false,
  instrument: null,
  spacesCount: 0,
  checked: true,
  refresh: async () => {},
  logout: async () => {},
}

export const AccountContext = createContext<AccountInfo>(defaultAccount)

export function useAccount(): AccountInfo {
  return useContext(AccountContext)
}

export function AccountBoundary({
  children,
  inline = false,
}: {
  children: ReactNode
  inline?: boolean
}) {
  const web = isWebOrigin()
  const [account, setAccount] = useState<string | null>(web ? null : '')
  const [email, setEmail] = useState('')
  const [guest, setGuest] = useState(false)
  const [instrument, setInstrument] = useState<string | null>(null)
  const [spacesCount, setSpacesCount] = useState(0)
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [invitationState, setState] = useState<AccountInfo['invitationState']>('loading')
  const generation = useRef(0)
  const leaving = useRef(false)
  const clear = useCallback(() => {
    leaving.current = true
    generation.current++
    setInvitations([])
  }, [])
  const load = useCallback(async (id: string) => {
    if (!id || leaving.current) return
    const request = ++generation.current
    try {
      const res = await fetch('/api/v1/invitations', {
        headers: { 'X-StemProof-Account': id },
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      })
      if (request !== generation.current) return
      if (res.status === 412 || res.status === 401) {
        clear()
        location.reload()
        return
      }
      if (!res.ok) throw Error()
      const data = await res.json()
      if (!Array.isArray(data.invitations)) throw Error()
      if (request === generation.current) {
        setInvitations(data.invitations)
        setState('ready')
      }
    } catch {
      if (request === generation.current) setState('error')
    }
  }, [clear])
  useEffect(() => {
    if (!invitations.length) return
    const timer = setTimeout(() => {
      setInvitations(rows => rows.filter(row => Date.parse(row.expires) > Date.now()))
    }, Math.max(0, Date.parse(invitations[0]!.expires) - Date.now()))
    return () => clearTimeout(timer)
  }, [invitations])
  const checkingRef = useRef(0)
  const accountRef = useRef(account)
  accountRef.current = account

  const check = useCallback(async () => {
    if (!web || leaving.current) return
    const request = ++checkingRef.current
    let id = ''
    let nextEmail = ''
    let nextGuest = false
    let nextSpaces = 0
    let nextPart = null
    try {
      const response = await fetch('/api/v1/me', {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      if (response.ok && response.headers.get('Content-Type')?.includes('application/json')) {
        const data = await response.json()
        if (/^[a-f0-9-]{36}$/.test(data.id)) {
          id = data.id
          nextEmail = typeof data.email === 'string' ? data.email : ''
          nextGuest = Boolean(data.guest)
          nextSpaces = Array.isArray(data.spaces) ? new Set(data.spaces.map((s: { id: string }) => s.id)).size : 0
          const query = new URLSearchParams(location.search)
          if (nextSpaces && query.has('project')) {
            nextPart = data.spaces.find((s: { id: string; project: string }) =>
              s.id === query.get('space') && s.project === query.get('project'))?.part ?? null
          }
        }
      } else if (response.status !== 401 && accountRef.current !== null) {
        return
      }
    } catch {
      if (accountRef.current !== null) return
    }
    if (request !== checkingRef.current || leaving.current) return
    if (accountRef.current !== null && accountRef.current !== id) {
      clear()
      location.reload()
      return
    }
    selectPrincipal(id)
    setAccount(id)
    setEmail(nextEmail)
    setGuest(nextGuest)
    setInstrument(nextPart)
    setSpacesCount(nextSpaces)
    if (id && !nextGuest) await load(id)
  }, [web, clear, load])

  const logout = useCallback(async () => {
    if (!web) return
    const response = await fetch('/api/v1/logout', {
      signal: AbortSignal.timeout(8000),
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'X-StemProof-Account': principal || 'anonymous' },
    }).catch(() => null)
    if (!response?.ok || !(await response.json().catch(() => null))?.ok)
      throw Error('Sign-out could not be confirmed. Check your connection and try again.')
    clear()
    history.replaceState(null, '', '/#app')
    location.reload()
  }, [web, clear])

  useEffect(() => {
    if (!web) return
    let active = true
    const runCheck = () => {
      if (active) void check()
    }
    if (account === null) runCheck()
    const visibleCheck = () => { if (!document.hidden) runCheck() }
    const timer = setInterval(visibleCheck, 60000)
    document.addEventListener('visibilitychange', visibleCheck)
    window.addEventListener('focus', runCheck)
    window.addEventListener('pageshow', runCheck)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', visibleCheck)
      clearInterval(timer)
      window.removeEventListener('focus', runCheck)
      window.removeEventListener('pageshow', runCheck)
    }
  }, [web, account, check])

  return (
    <AccountContext.Provider
      value={{
        id: account ?? '',
        email,
        guest,
        instrument,
        spacesCount,
        checked: account !== null,
        invitations,
        invitationState,
        removeInvitation: id => {
          generation.current++
          setInvitations(rows => rows.filter(row => row.id !== id))
        },
        refreshInvitations: () => load(account ?? ''),
        refresh: check,
        logout,
      }}
    >
      {account === null && !inline ? (
        <PageSkeleton variant="panel" label="Opening your workspace…" />
      ) : (
        children
      )}
    </AccountContext.Provider>
  )
}
