import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

import { assertStudioOrigin, TESTNET_TRUST } from '../../../packages/stellar/src/identity.ts'
import { DEPLOYMENTS, TESTNET as base } from '../../../packages/stellar/src/deployment.ts'
import { CollectionError } from './backoff.ts'

export const providers = Object.freeze({
  testnet: Object.freeze({
    archive: 'https://history.stellar.org/prd/core-testnet/core_testnet_001',
    validators: TESTNET_TRUST.validatorFileSha256,
    exnodeNetwork: 'testnet',
  }),
  mainnet: Object.freeze({ archive: null, validators: null, exnodeNetwork: 'public' }),
})

export function receiptDeployment(epoch: string) {
  const record = DEPLOYMENTS.find(entry => entry.epoch === epoch)
  if (!record) throw Error('Unknown receipt profile or deployment')
  return Object.freeze({
    profile: record.epoch, checkout: record.checkout, network: record.network,
    rpc: record.rpcUrl, passphrase: record.networkPassphrase, nativeSac: record.nativeSac,
    archive: providers[record.network].archive,
  })
}

export const TESTNET = receiptDeployment(base.epoch)

export function assertCollector(profile: Profile) {
  const enrolled = receiptDeployment(profile.profile)
  if (profile.checkout !== enrolled.checkout) throw new CollectionError('unrelated')
  if ((Object.keys(enrolled) as (keyof typeof enrolled)[]).some(key => profile[key] !== enrolled[key]))
    throw new CollectionError('unsupported')
}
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const deployment = receiptDeployment(env.RECEIPT_PROFILE ?? '')
  if (env.RECEIPT_PROFILE !== deployment.profile ||
      (env.RECEIPT_RPC ?? deployment.rpc) !== deployment.rpc ||
      (env.RECEIPT_ARCHIVE ?? deployment.archive) !== deployment.archive ||
      (env.RECEIPT_CHECKOUT ?? deployment.checkout) !== deployment.checkout ||
      (env.RECEIPT_NETWORK ?? deployment.network) !== deployment.network) {
    throw new Error('Unknown receipt profile or deployment')
  }
  const origins = (env.RECEIPT_ORIGINS ?? '').split(',').map(assertStudioOrigin)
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
