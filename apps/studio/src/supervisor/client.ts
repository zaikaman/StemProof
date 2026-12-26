import type { Cloud } from '../workspace/cloudFiles'
import { HumanApprovalRequiredError, type EscalationReason } from './agentClient'
const base = '/api/v3/supervisor/'
const errors: Record<string, string> = {
  quota: 'Daily allowance used. Try after midnight UTC.',
  busy: 'Another request is running. Try again shortly.',
  session: 'Session expired. Reconnect your wallet or reopen Supervisor.',
  provider: 'The provider did not return a usable plan. Try again.',
  timeout: 'The request timed out. Retry or continue manually.',
  size: 'Shorten the request or use fewer clips.',
  input: 'Check the request and clip limits.',
  HUMAN_APPROVAL_REQUIRED: 'Human approval is required before this agent can proceed.',
}
export class SupervisorDisabledError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SupervisorDisabledError'
  }
}
export async function capabilities(guest: string, signal: AbortSignal) {
  const response = await fetch(base + 'capabilities', {
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: guest ? { 'X-Supervisor-Session': guest } : {},
  })
  if (response.status === 404 && import.meta.env.DEV)
    throw new SupervisorDisabledError(
      'The running catalog lacks Supervisor. Save your work before restarting pnpm dev. Restarting resets disposable orders and accounts.',
    )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('Supervisor is unavailable. Check the workspace service and its /api/v3/supervisor route.')
  const info = await response.json()
  if (!info.enabled) throw new SupervisorDisabledError(String(info.diagnostic || 'Supervisor is not available right now.'))
  return String(info.guest)
}
export async function ask(input: object, signal: AbortSignal, guest: string, send?: Cloud['supervisor']) {
  const id = crypto.randomUUID()
  const body = JSON.stringify({ ...input, id })
  const response = send
    ? await send(body, signal)
    : await fetch(base + 'turn', {
        method: 'POST',
        body,
        signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: { 'X-Supervisor-Session': guest, 'Content-Type': 'application/json' },
      })
  const data = await response.json()
  if (!response.ok || data.id !== id) {
    if (response.status === 409 && (data.code === 'HUMAN_APPROVAL_REQUIRED' || data.error === 'HUMAN_APPROVAL_REQUIRED')) {
      throw new HumanApprovalRequiredError({
        reason: (data.reason as EscalationReason) ?? 'private_offer',
        message: String(data.message ?? errors.HUMAN_APPROVAL_REQUIRED),
        procurementId: typeof data.procurementId === 'string' ? data.procurementId : undefined,
        remainingCapUnits: typeof data.remainingCapUnits === 'string' ? data.remainingCapUnits : undefined,
        zeroSpend: true,
      })
    }
    throw Error(
      (typeof data.message === 'string' && data.message) ||
      errors[data.error] ||
      'Could not complete the request. Try again.',
    )
  }
  return data.proposal
}
