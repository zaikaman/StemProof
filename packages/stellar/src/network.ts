import { LEGACY_TESTNET_IDENTITY } from './identity.ts'
import { Asset, Networks, hash, rpc } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { TESTNET } from './deployment.ts'
import { CheckoutError } from './errors.ts'
import type { Purchase } from './types.ts'

export type Profile = Readonly<{[K in keyof typeof TESTNET]: typeof TESTNET[K] extends number ? number : string}>

export function resolveProfile(epoch: string): Profile {
  if (epoch === LEGACY_TESTNET_IDENTITY.epoch) return { ...LEGACY_TESTNET_IDENTITY, rpcUrl: TESTNET.rpcUrl }
  if (epoch !== TESTNET.epoch || Networks.TESTNET !== TESTNET.networkPassphrase ||
      Asset.native().contractId(Networks.TESTNET) !== TESTNET.nativeSac ||
      Buffer.from(hash(Buffer.from(Networks.TESTNET))).toString('hex') !== TESTNET.networkId)
    throw new CheckoutError('UntrustedNetwork')
  return TESTNET
}

export function assertProfile(profile: Profile, order?: Purchase) {
  const enrolled = resolveProfile(profile.epoch)
  if ((Object.keys(enrolled) as (keyof Profile)[]).some(key=>profile[key] !== enrolled[key]) ||
      (order && (order.networkId !== enrolled.networkId || order.checkout !== enrolled.checkout ||
        order.nativeSac !== enrolled.nativeSac))) throw new CheckoutError('UntrustedNetwork')
}

export function rpcServer(profile: Profile) {
  assertProfile(profile)
  return new rpc.Server(TESTNET.rpcUrl, {timeout: 10000})
}

type LedgerInfo = {sequence:number, protocolVersion:string|number, closeTime:string|number}
type NetworkReader = {
  getNetwork(): Promise<{passphrase:string,protocolVersion:string|number}>
  getLatestLedger(): Promise<LedgerInfo>
}

export function checkLedger(profile: Profile, ledger: LedgerInfo) {
  if (!Number.isSafeInteger(ledger.sequence) || ledger.sequence < profile.firstLedger ||
      String(ledger.protocolVersion) !== String(profile.protocol) ||
      !Number.isSafeInteger(Number(ledger.closeTime)) ||
      Math.abs(Number(ledger.closeTime)-Date.now()/1000) > 60)
    throw new CheckoutError('UntrustedNetwork')
}

export async function checkNetwork(server: NetworkReader, profile: Profile) {
  assertProfile(profile)
  const [network,ledger] = await Promise.all([server.getNetwork(),server.getLatestLedger()])
  if (network.passphrase !== profile.networkPassphrase || String(network.protocolVersion) !== String(profile.protocol))
    throw new CheckoutError('UntrustedNetwork')
  checkLedger(profile, ledger)
  return ledger.sequence
}

export function testnetTxUrl(txHash: string): string {
  return 'https://stellar.expert/explorer/testnet/tx/' + encodeURIComponent(txHash.trim())
}

export function testnetAccountUrl(account: string): string {
  return 'https://stellar.expert/explorer/testnet/account/' + encodeURIComponent(account.trim())
}

export function testnetContractUrl(contractId: string): string {
  return 'https://lab.stellar.org/r/testnet/contract/' + encodeURIComponent(contractId.trim())
}
