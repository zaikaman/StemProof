import { invocationEvidence } from '@stemproof/stellar/reconstruct'
import { assertCollector, type Profile } from './config.ts'
import { CollectionError } from './backoff.ts'

export interface Capture {
  txHash: string
  ledger: number
  envelopeXdr: string
  resultXdr: string
  resultMetaXdr: string
  feeStroops: string
}

function delay(value: string | null) {
  if (!value) return
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds)
}

/** Bound decoded bytes even with chunked transfer encoding or compression. */
export async function upstreamJson(request: typeof fetch, url: string, init: RequestInit, limit: number) {
  const response = await request(url, { ...init, redirect: 'error' })
  const reader = response.body?.getReader()
  try {
    if (!response.ok || !reader) {
      throw new CollectionError(response.status === 429 ? 'throttled' : 'unavailable',
        delay(response.headers.get('retry-after')))
    }
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new CollectionError('unsupported')
      chunks.push(value)
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)))
  } finally {
    await reader?.cancel().catch(() => {})
  }
}

export async function capture(profile: Profile, txHash: string, signal: AbortSignal,
  request: typeof fetch = fetch): Promise<Capture | null> {
  assertCollector(profile)
  const rpc = await upstreamJson(request, profile.rpc, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash: txHash } }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  }, 18 << 20)
  if (rpc?.jsonrpc !== '2.0' || rpc.id !== 1 || !rpc.result || rpc.error) throw new CollectionError('unavailable')
  const { status, ledger, envelopeXdr, resultXdr, resultMetaXdr, feeBump } = rpc.result
  if (rpc.result.txHash !== undefined && rpc.result.txHash !== txHash) throw new CollectionError('contradiction')
  if (status === 'NOT_FOUND') return null
  if (status === 'FAILED') throw new CollectionError('failed')
  if (status !== 'SUCCESS') throw new CollectionError('unsupported')
  // Only allow these public fields into persistent storage, even if upstream
  // adds arbitrary additional properties in a later release.
  const record = { txHash, ledger, envelopeXdr, resultXdr, resultMetaXdr }
  try {
    const { checkout, feeStroops, feeBump: actualFeeBump } = invocationEvidence(record, profile.passphrase)
    if (typeof feeBump === 'boolean' && feeBump !== actualFeeBump) {
      throw new CollectionError('contradiction')
    }
    if (checkout !== profile.checkout) throw new CollectionError('unrelated')
    return { ...record, feeStroops }
  } catch (error) {
    if (error instanceof CollectionError) throw error
    throw new CollectionError('unsupported')
  }
}
