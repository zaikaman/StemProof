import { Asset, StrKey } from '@stellar/stellar-sdk/base'
import { Buffer } from 'buffer'
import { NETWORKS } from './identity.ts'

export const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'
const net = NETWORKS.testnet
export const TESTNET_USDC = Object.freeze({
  symbol: 'USDC', decimals: 7, allowsFreshGCreation: false,
  contractId: new Asset('USDC', USDC_ISSUER).contractId(net.networkPassphrase),
})
export const TESTNET_XLM = Object.freeze({
  symbol: 'XLM', decimals: 7, allowsFreshGCreation: true, contractId: net.nativeSac,
})
export const TESTNET_ASSETS = Object.freeze([TESTNET_XLM, TESTNET_USDC])

export function encodeTreasury(contract: string, id: string) {
  if (!StrKey.isValidContract(contract) || !/^(0|[1-9][0-9]{0,19})$/.test(id) ||
      BigInt(id) > 0xffffffffffffffffn) throw Error('Enter a contract and an unsigned 64-bit routing ID.')
  const bytes = Buffer.alloc(40)
  bytes.set(StrKey.decodeContract(contract))
  new DataView(bytes.buffer, bytes.byteOffset, 40).setBigUint64(32, BigInt(id))
  return StrKey.encodeMuxedContract(bytes)
}

export function decodeTreasury(address: string) {
  if (!StrKey.isValidMuxedContract(address)) throw Error('Enter a valid W-address.')
  const bytes = Buffer.from(StrKey.decodeMuxedContract(address))
  const contract = StrKey.encodeContract(bytes.subarray(0, 32))
  const id = new DataView(bytes.buffer, bytes.byteOffset, 40).getBigUint64(32).toString()
  if (address !== encodeTreasury(contract, id)) throw Error('Enter a canonical W-address.')
  return { contract, id }
}

export function payoutTarget(payee: string, muxId?: string | null) {
  if (muxId == null && StrKey.isValidEd25519PublicKey(payee)) return { base: payee, destination: payee }
  if (muxId != null && StrKey.isValidContract(payee)) return { base: payee, destination: encodeTreasury(payee, muxId) }
  if (StrKey.isValidMuxedContract(payee)) {
    const { contract, id } = decodeTreasury(payee)
    if (id === muxId) return { base: contract, destination: payee }
  }
  throw Error('MUXED_PAYEE_MISMATCH')
}

export function orderAsset(order: {
  nativeSac: string
  asset?: string
  items: readonly { asset?: string, payee: string, payeeMuxId?: string | null }[]
}) {
  const id = order.asset ?? order.nativeSac
  const asset = TESTNET_ASSETS.find(a => a.contractId === id)
  if (!asset || order.nativeSac !== net.nativeSac) throw Error('ASSET_NOT_ALLOWED')
  for (const item of order.items) {
    if (item.asset !== undefined && item.asset !== id) throw Error('Mixed currencies. Choose recordings in one currency.')
    payoutTarget(item.payee, item.payeeMuxId)
  }
  return asset
}
