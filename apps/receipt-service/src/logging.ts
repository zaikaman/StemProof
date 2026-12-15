import { randomUUID } from 'node:crypto'
import type { State } from './store.ts'

export type Logger = (line: string) => void

// No free-form strings, headers, paths, errors or job payloads cross this boundary.
export function logRequest(log: Logger, started: number, status: number, state?: State) {
  log(JSON.stringify({
    requestId: randomUUID(),
    elapsedMs: Math.max(0, Math.round(performance.now() - started)),
    state: state ?? null,
    status,
    failure: status >= 500 ? 'service' : status === 429 ? 'rate_limit' :
      status === 409 ? 'not_available' : status >= 400 ? 'request' : null,
  }))
}
