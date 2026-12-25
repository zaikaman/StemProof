import { limits } from '../../../../packages/protocolLimits.ts'
import { strictJson } from '@stemproof/generated/stemproof.js'

export const MAX_PROOF = limits.proof
const states = ['pending_rpc', 'waiting_archive', 'assembling', 'available', 'blocked'] as const
export interface ReceiptStatus {
  profile: string
  txHash: string
  state: typeof states[number]
  ledger: number | null
  reason: string | null
  retryAfterSeconds: number | null
}

export class ReceiptError extends Error {
  constructor(readonly status: number, readonly retryAfterSeconds: number | null) {
    super('Collector request failed (' + status + ')')
  }
}

function retryDelay(response: Response): number | null {
  const value = response.headers.get('retry-after')
  if (!value) return null
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 0xffffffff ? seconds : null
}

// Content-Length can be absent or inaccurate. Never allocate from a remote
// length before validating it, and enforce the same cap on streamed data.
async function read(response: Response, limit: number, signal: AbortSignal): Promise<Uint8Array> {
  const length = response.headers.get('content-length')
  const encoding = response.headers.get('content-encoding')
  if (!response.body || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      (length !== null && (!/^[1-9]\d*$/.test(length) || Number(length) > limit))) {
    await response.body?.cancel()
    throw new Error('Invalid collector response headers')
  }
  const expected = length && (!encoding || encoding === 'identity') ? Number(length) : null
  const reader = response.body.getReader()
  let bytes = new Uint8Array(expected ?? Math.min(limit, 65536))
  let size = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      if (size + value.length > (expected ?? limit)) throw new Error('Oversized collector response')
      if (size + value.length > bytes.length) {
        const next = new Uint8Array(Math.min(limit, Math.max(size + value.length, bytes.length * 2)))
        next.set(bytes)
        bytes = next
      }
      bytes.set(value, size)
      size += value.length
    }
    signal.throwIfAborted()
    if (!size || (expected !== null && size !== expected)) throw new Error('Incomplete collector response')
    return bytes.length === size ? bytes : bytes.slice(0, size)
  } finally {
    await reader.cancel()
  }
}

function parseStatus(bytes: Uint8Array, profile: string, txHash: string): ReceiptStatus {
  const status: ReceiptStatus = JSON.parse(strictJson(bytes))
  const {state, ledger, reason, retryAfterSeconds} = status
  const validNumber = (n: number) => Number.isInteger(n) && n > 0 && n <= 0xffffffff
  if (Object.keys(status).sort().join() !== 'ledger,profile,reason,retryAfterSeconds,state,txHash' ||
      status.profile !== profile || status.txHash !== txHash || !states.includes(state) ||
      (ledger !== null && !validNumber(ledger)) ||
      (state === 'pending_rpc' ? ledger !== null : state !== 'blocked' && ledger === null) ||
      (reason !== null && (typeof reason !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(reason))) ||
      (state === 'blocked' && !reason) ||
      (state === 'pending_rpc' && reason !== null) ||
      (retryAfterSeconds !== null && !validNumber(retryAfterSeconds))) {
    throw new Error('Invalid collector status')
  }
  return status
}

export class ReceiptClient {
  private readonly origin: string

  constructor(base: string, private readonly transport: typeof fetch = globalThis.fetch.bind(globalThis)) {
    const url = new URL(base)
    const local = url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    if ((!local && url.protocol !== 'https:') || url.href !== url.origin + '/') {
      throw new Error('Expected secure collector origin or loopback')
    }
    this.origin = url.origin
  }

  async ready(profile: string, cancel?: AbortSignal): Promise<boolean> {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(profile)) throw new Error('Invalid profile')
    const timeout = AbortSignal.timeout(10000)
    const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
    signal.throwIfAborted()
    try {
      const response = await this.transport(this.origin + '/v1/receipts/' + profile + '/ready', {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
        redirect: 'error', cache: 'no-store', signal,
      })
      if (response.status !== 200) {
        await response.body?.cancel()
        return false
      }
      const parsed = JSON.parse(strictJson(await read(response, 512, signal)))
      return Object.keys(parsed).length === 1 && parsed.ready === true
    } catch {
      signal.throwIfAborted()
      return false
    }
  }

  register(profile: string, txHash: string, signal?: AbortSignal) {
    return this.request('PUT', profile, txHash, signal)
  }

  status(profile: string, txHash: string, signal?: AbortSignal) {
    return this.request('GET', profile, txHash, signal)
  }

  bundle(profile: string, txHash: string, signal?: AbortSignal) {
    return this.request('bundle', profile, txHash, signal)
  }

  private request(mode: 'PUT' | 'GET', profile: string, hash: string, signal?: AbortSignal): Promise<ReceiptStatus>
  private request(mode: 'bundle', profile: string, hash: string, signal?: AbortSignal): Promise<Uint8Array>
  private async request(mode: 'PUT' | 'GET' | 'bundle', profile: string, hash: string, cancel?: AbortSignal) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(profile) || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid job')
    const bundle = mode === 'bundle'
    const timeout = AbortSignal.timeout(bundle ? 60000 : 15000)
    const signal = cancel ? AbortSignal.any([cancel,timeout]) : timeout
    signal.throwIfAborted()
    const path = this.origin + '/v1/receipts/' + profile + '/' + hash + (bundle ? '/bundle' : '')
    const response = await this.transport(path, {
      method: mode === 'PUT' ? 'PUT' : 'GET', credentials:'omit', referrerPolicy:'no-referrer',
      redirect:'error', cache:'no-store', signal,
    })
    const retry = retryDelay(response)
    if (response.status !== 200 && !(mode === 'PUT' && [202,409].includes(response.status))) {
      await response.body?.cancel()
      throw new ReceiptError(response.status, retry)
    }
    if (bundle) return read(response, MAX_PROOF, signal)
    const status = parseStatus(await read(response, 4096, signal), profile, hash)
    const expected = status.state === 'available' ? 200 : status.state === 'blocked' ? 409 : 202
    if (mode === 'PUT' && response.status !== expected) throw new Error('Contradictory registration')
    if (retry) status.retryAfterSeconds = Math.max(retry, status.retryAfterSeconds ?? 0)
    return status
  }
}
