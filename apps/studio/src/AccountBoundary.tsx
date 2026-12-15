import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { principal, selectPrincipal } from './orders/db'
import { isWebOrigin } from './webOrigin'

export interface AccountInfo {
  id: string
  email: string
  guest: boolean
  spacesCount: number
  checked: boolean
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const defaultAccount: AccountInfo = {
  id: '',
  email: '',
  guest: false,
  spacesCount: 0,
  checked: false,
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
  const [spacesCount, setSpacesCount] = useState(0)
  const checkingRef = useRef(false)
  const accountRef = useRef(account)
  accountRef.current = account

  const check = useCallback(async () => {
    if (!web || checkingRef.current) return
    checkingRef.current = true
    let id = ''
    let nextEmail = ''
    let nextGuest = false
    let nextSpaces = 0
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
          nextSpaces = Array.isArray(data.spaces) ? data.spaces.length : 0
        }
      } else if (response.status !== 401 && accountRef.current !== null) {
        return
      }
    } catch {
      if (accountRef.current !== null) return
    } finally {
      checkingRef.current = false
    }
    if (accountRef.current !== null && accountRef.current !== id) {
      location.reload()
      return
    }
    selectPrincipal(id)
    setAccount(id)
    setEmail(nextEmail)
    setGuest(nextGuest)
    setSpacesCount(nextSpaces)
  }, [web])

  const logout = useCallback(async () => {
    if (!web) return
    await fetch('/api/v1/logout', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'X-StemProof-Account': principal || 'anonymous' },
    }).catch(() => {})
    location.reload()
  }, [web])

  useEffect(() => {
    if (!web) return
    let active = true
    const runCheck = () => {
      if (active) void check()
    }
    if (account === null) runCheck()
    const timer = setInterval(runCheck, 60000)
    window.addEventListener('focus', runCheck)
    window.addEventListener('pageshow', runCheck)
    return () => {
      active = false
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
        spacesCount,
        checked: account !== null,
        refresh: check,
        logout,
      }}
    >
      {account === null && !inline ? (
        <p className="room room-note" role="status">
          Opening your workspace…
        </p>
      ) : (
        children
      )}
    </AccountContext.Provider>
  )
}
