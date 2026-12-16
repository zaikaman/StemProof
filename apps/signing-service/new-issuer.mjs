import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseProfile, deploymentDigest, digest } from '../workspace-service/src/profile.ts'
import { TESTNET_IDENTITY } from '../../packages/stellar/src/identity.ts'

// Called by provision.ps1 through a private pipe. Never print key material to a terminal.
if (process.stdout.isTTY || process.argv[2] !== '--new-testnet-issuer') throw Error('Use provision.ps1')
const [, , , endpoint, first, last, expiry] = process.argv
const validators = readFileSync(new URL('../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex')
const profile = JSON.stringify({
  issuer: 'stemproof-' + TESTNET_IDENTITY.epoch + '-' + raw.slice(0, 16),
  publicKey: raw,
  reviewer: null,
  endpoint,
  firstLedger: Number(first),
  lastLedger: Number(last),
  expires: expiry,
  deploymentDigest,
  validatorDigest: digest(validators),
})
const { profile: parsed } = parseProfile(profile, validators)
if (parsed.expires <= Date.now()) throw Error('Expired issuer')
process.stdout.write(
  JSON.stringify({
    WORKSPACE_AUTHORITY: profile,
    WORKSPACE_AUTHORITY_TOKEN: randomBytes(32).toString('hex'),
    AUTHORITY_PKCS8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  }),
)
