import { readFileSync } from 'node:fs'
import { canonical, verifyPacket, type Payload } from '../../../packages/ui/src/managedTrust.ts'
import { parseProfile, type Profile } from './profile.ts'
export { deploymentDigest, policyBytes } from './profile.ts'

export type Authority = Profile & { sign: (bytes: Uint8Array) => Promise<string> }

export function loadAuthority(env = process.env): Authority | undefined {
  if (!env.WORKSPACE_AUTHORITY) return
  const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
  const { endpoint, profile } = parseProfile(env.WORKSPACE_AUTHORITY, validators)
  const token = env.WORKSPACE_AUTHORITY_TOKEN
  if (!token) throw Error('Missing authority token')
  return {
    ...profile,
    async sign(bytes) {
      // Only repeat an identical, side-effect-free signing request on transient gateway errors.
      const signal = AbortSignal.timeout(8000)
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await fetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: new Uint8Array(bytes),
        })
        if (result.status !== 200 || !result.headers.get('content-type')?.startsWith('application/json')) {
          await result.body?.cancel()
          if (!attempt && [502, 503, 504].includes(result.status)) continue
          break
        }
        const reader = result.body!.getReader()
        const data = new Uint8Array(1024)
        let size = 0
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            data.set(value, size)
            size += value.length
          }
        } finally {
          await reader.cancel()
        }
        const response = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size)))
        if (
          Object.keys(response).length === 1 &&
          typeof response.signature === 'string' &&
          /^[a-f0-9]{128}$/.test(response.signature)
        )
          return response.signature
        break
      }
      throw Error('Signing unavailable')
    },
  }
}
export async function signed(authority: Authority, payload: Payload) {
  const signature = await authority.sign(new TextEncoder().encode(canonical(payload)))
  const packet = { payload, signature }
  await verifyPacket(packet, [authority])
  if (Date.now() >= authority.expires) throw Error('Authority expired')
  return packet
}
