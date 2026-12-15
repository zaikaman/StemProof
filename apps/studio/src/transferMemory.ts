// Tab-local, account-bound cache. Never retain a passphrase or unlocked key.
let record: { account: string; backup: string } | undefined
const observers = new Set<() => void>()
export function watchTransfer(notify: () => void) {
  observers.add(notify)
  return () => {
    observers.delete(notify)
  }
}
export function rememberedTransfer(account: string) {
  return record?.account === account ? record.backup : undefined
}
export function forgetTransfer() {
  record = undefined
  for (const notify of observers) notify()
}
export function rememberTransfer(account: string, backup: string) {
  if (!account) throw Error('Sign in before saving a transfer key.')
  record = { account, backup }
  for (const notify of observers) notify()
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', forgetTransfer)
