import type { PayoutWallet } from '@stemproof/stellar'
import { TESTNET } from '../../../../packages/stellar/src/deployment'
import { authorize, EMPTY_PAYLOAD_DIGEST, enc, request, uploadApiOrigin } from '../catalog/api'
import { fromBase64, toBase64 } from './recoveryExport'

export type RemoteFile = { parts: string[]; bytes: number; secret: string }
export const conflict = 'Another device saved changes. Your edits are safe here. Reload to compare copies.'

async function signedSession(wallet: PayoutWallet, signal: AbortSignal) {
  signal.throwIfAborted()
  const auth = await authorize(wallet, 'sync_workspace', wallet.account, {
    api: '/api/v2/',
    deployment: TESTNET,
    payloadDigest: EMPTY_PAYLOAD_DIGEST,
  })
  signal.throwIfAborted()
  const { token, workspaceKey } = await request<{ token: unknown; workspaceKey: unknown }>(
    'sync/open',
    enc({ ...auth, wallet: wallet.account }),
  )
  if (![token, workspaceKey].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)))
    throw Error('Invalid account session.')
  return { token: String(token), workspaceKey: String(workspaceKey) }
}

export async function connectCloud(wallet: PayoutWallet, signal: AbortSignal) {
  const initial = await signedSession(wallet, signal)
  let token = initial.token
  const controller = new AbortController()
  async function send(path: string, body?: BodyInit, renew = true): Promise<Response> {
    const apiOrigin = path === 'objects' && body !== undefined ? uploadApiOrigin() : ''
    const response = await fetch((apiOrigin ? apiOrigin : '') + '/api/v2/sync/' + path, {
      headers: { Authorization: 'Bearer ' + token },
      ...(body !== undefined ? { method: 'POST', body } : {}),
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
    })
    if (response.status === 409) throw Error(conflict)
    if (response.status === 401 && renew) {
      const next = await signedSession(wallet, controller.signal)
      if (next.workspaceKey !== initial.workspaceKey) throw Error('Account key changed. Reload before saving.')
      token = next.token
      return send(path, body, false)
    }
    if (response.status === 401) throw Error('Could not renew the account session.')
    if (response.status === 413) throw Error('Account storage limit reached. Keep a local backup.')
    if (!response.ok) throw Error('Account storage unavailable. Check your connection and retry.')
    return response
  }
  return {
    supervisor(body: string, signal: AbortSignal, operation:'turn'|'media'|'session'='turn') {
      return fetch('/api/v3/supervisor/'+operation, {
        ...(operation==='session'?{}:{method:'POST',body}), credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type':'application/json' },
        signal: AbortSignal.any([controller.signal, signal]),
      })
    },
    agentPay(url: string, init: RequestInit = {}) {
      return fetch(url, {
        ...init,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          Authorization: 'Bearer ' + token,
        },
        signal: init.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal,
      })
    },
    authToken() {
      return token
    },
    workspaceKey: initial.workspaceKey,
    close() {
      if (controller.signal.aborted) return
      controller.abort()
      void fetch('/api/v2/sync/close', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token }, keepalive: true,
        credentials: 'omit', redirect: 'error',
      }).catch(() => {})
    },
    async revision(): Promise<number> {
      return (await (await send('revision')).json()).revision
    },
    async read(): Promise<{ revision: number; envelope: string | null }> {
      return (await send('state')).json()
    },
    async write(revision: number, envelope: string, files: RemoteFile[]) {
      await send('state', JSON.stringify({ revision, envelope, objects: files.flatMap(f => f.parts) }))
    },
    async upload(name: string, bytes: Uint8Array): Promise<RemoteFile> {
      const secret = crypto.getRandomValues(new Uint8Array(32))
      const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt'])
      const size = 4 * 1024 * 1024 - 28
      const partCount = Math.max(1, Math.ceil(bytes.length / size))
      const parts = Array.from<string>({ length: partCount })
      let next = 0
      const workers = Math.min(3, partCount)
      await Promise.all(Array.from({ length: workers }, async () => {
        while (next < partCount) {
          const index = next++
          const start = index * size
          const iv = crypto.getRandomValues(new Uint8Array(12))
          const additionalData = enc([wallet.account, name, index, bytes.length])
          const encrypted = await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData },
            key,
            bytes.slice(start, start + size),
          )
          const { id } = await (await send('objects', new Blob([iv, encrypted]))).json()
          parts[index] = id
        }
      }))
      return { parts, bytes: bytes.length, secret: toBase64(secret) }
    },
    async download(name: string, file: RemoteFile) {
      if (!Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > 128 * 1024 ** 2)
        throw Error('Invalid recording or purchase backup size.')
      const bytes = new Uint8Array(file.bytes)
      const key = await crypto.subtle.importKey('raw', fromBase64(file.secret).slice(), 'AES-GCM', false, ['decrypt'])
      let offset = 0
      for (const [index, id] of file.parts.entries()) {
        if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid private file reference.')
        const data = await (await send('objects/' + id)).arrayBuffer()
        const additionalData = enc([wallet.account, name, index, bytes.length])
        const decrypted = await crypto.subtle.decrypt({
          name: 'AES-GCM', iv: data.slice(0, 12), additionalData,
        }, key, data.slice(12)).catch(() => {
          throw Error('Recording or purchase backup failed its integrity check. The previous workspace is unchanged.')
        })
        bytes.set(new Uint8Array(decrypted), offset)
        offset += decrypted.byteLength
      }
      if (offset !== file.bytes) throw Error('Incomplete private file.')
      return bytes
    },
  }
}
export type Cloud = Awaited<ReturnType<typeof connectCloud>>
