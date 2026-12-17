import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

// Re-enrol after a reset. These values must match the independently checked
// deployments in packages/stellar/src/identity.ts, never caller-supplied URLs.
export const LEGACY_TESTNET = Object.freeze({
  profile: 'testnet-p30-20261215',
  network: 'testnet' as const,
  rpc: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  checkout: 'CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ',
  nativeSac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  archive: 'https://history.stellar.org/prd/core-testnet/core_testnet_001',
})

export const TESTNET = Object.freeze({
  ...LEGACY_TESTNET,
  profile: 'testnet-p30-20261217',
  checkout: 'CAOVXXJVZ5LMXMO6S2YRCVTW6FNKNLXHSQ7UVS3LLO5AY5IRHCSTPF7V',
})

export type Profile = Readonly<{
  profile: string
  network: 'testnet'
  rpc: string
  passphrase: string
  checkout: string
  nativeSac: string
  archive: string
  exnode: string
}>
export type Config = {
  profile: Profile
  host: string
  port: number
  directory: string
  origins: string[]
}

function origin(value: string) {
  const url = URL.parse(value)
  if (!url || url.origin !== value ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw new Error('Invalid studio origin')
  }
  return value
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const deployment = env.RECEIPT_PROFILE === LEGACY_TESTNET.profile ? LEGACY_TESTNET : TESTNET
  if (env.RECEIPT_PROFILE !== deployment.profile ||
      (env.RECEIPT_RPC ?? deployment.rpc) !== deployment.rpc ||
      (env.RECEIPT_ARCHIVE ?? deployment.archive) !== deployment.archive ||
      (env.RECEIPT_CHECKOUT ?? deployment.checkout) !== deployment.checkout ||
      (env.RECEIPT_NETWORK ?? deployment.network) !== deployment.network) {
    throw new Error('Unknown receipt profile or deployment')
  }
  const origins = (env.RECEIPT_ORIGINS ?? '').split(',').map(origin)
  const host = env.HOST ?? '127.0.0.1'
  const port = Number(env.PORT ?? 8787)
  if (!['127.0.0.1', '0.0.0.0', '::1'].includes(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid collector address')
  }
  const directory = env.RECEIPT_DATA_DIR ?? ''
  const exnode = env.EXNODE_PATH ?? ''
  if (!isAbsolute(directory) || !statSync(directory).isDirectory()) throw new Error('Missing collector volume')
  accessSync(directory, constants.R_OK | constants.W_OK)
  if (!isAbsolute(exnode) || !statSync(exnode).isFile()) throw new Error('Missing exnode executable')
  accessSync(exnode, constants.X_OK)
  return { host, port, directory, origins, profile: Object.freeze({ ...deployment, exnode }) }
}
