import { once } from 'node:events'
import { serve } from '@hono/node-server'
import postgres from 'postgres'
import { secret } from '../src/auth.ts'
import { signingService } from '../src/authority.ts'
import { parseProfile, deploymentDigest, digest } from '../src/profile.ts'

export async function localAuthority(t, port, password, profile) {
  const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])
  profile.publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('hex')
  const token = secret()
  const { sign, validators, ...rest } = profile
  const settings = {
    ...rest,
    expires: new Date(profile.expires).toISOString(),
    deploymentDigest,
    validatorDigest: digest(validators),
    endpoint: 'https://localhost/sign',
  }
  const reader = postgres({
    host: '127.0.0.1',
    port: Number(port),
    username: 'stemproof_signer',
    password,
    database: 'postgres',
    fetch_types: false,
    connection: { default_transaction_read_only: true },
  })
  const offline = postgres({ host: '127.0.0.1', port: 1, connect_timeout: 1 })
  let app = signingService(reader, profile, keys.privateKey, token)
  const server = serve({ fetch: (req) => app.fetch(req), hostname: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/sign'
  t.after(async () => {
    server.close()
    await Promise.all([reader.end(), offline.end()])
  })
  const send = (body, auth = token) =>
    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: 'Bearer ' + auth }) },
      body,
    })
  profile.sign = async (bytes) => {
    const started = performance.now()
    const response = await send(Buffer.from(bytes).toString())
    console.log('Node signer', response.status, Math.round(performance.now() - started), 'ms')
    if (!response.ok) throw Error('Signing unavailable')
    return (await response.json()).signature
  }
  return {
    send,
    configure(fields, disconnected = false) {
      const configured = parseProfile(JSON.stringify({ ...settings, ...fields }), validators)
      app = signingService(disconnected ? offline : reader, configured.profile, keys.privateKey, token)
    },
  }
}
