import { hash, Keypair, StrKey } from '@stellar/stellar-sdk/base'
import { Buffer } from 'buffer'
import { orderAsset, payoutTarget } from './assets.ts'
import type { Purchase, StandingGrantInput } from './types.ts'

function fixed(value: string) {
  if (!/^[a-f0-9]{64}$/.test(value)) throw Error('Invalid digest')
  return Buffer.from(value, 'hex')
}

function uint(value: string | number, size: number) {
  if (!/^(0|[1-9][0-9]{0,19})$/.test(String(value)) || BigInt(value) >= 1n << BigInt(size * 8)) {
    throw Error('Invalid unsigned value')
  }
  return Buffer.from(BigInt(value).toString(16).padStart(2 * size, '0'), 'hex')
}

function optional(bytes?: Uint8Array) {
  return bytes ? Buffer.concat([Buffer.from([1]), bytes]) : Buffer.from([0])
}

function digest(tag: string, ...fields: Uint8Array[]) {
  return Buffer.from(hash(Buffer.concat([Buffer.from('StemProof/v4/' + tag + '\0'), ...fields])))
}

type Grant = Omit<StandingGrantInput, 'slot'>
export function assetGrantDigest(g: Grant) {
  const target = payoutTarget(g.payee, g.payeeMuxId)
  return digest('standing_grant', fixed(g.networkId), StrKey.decodeContract(g.checkout),
    StrKey.decodeContract(g.asset ?? g.nativeSac), fixed(g.musician),
    g.payeeMuxId == null ? StrKey.decodeEd25519PublicKey(target.base) : StrKey.decodeContract(target.base),
    optional(g.payeeMuxId == null ? undefined : uint(g.payeeMuxId, 8)), fixed(g.source),
    uint(g.minPrice, 8), uint(g.allowedFlags, 2), uint(g.useCode, 1), uint(g.validFrom, 8),
    uint(g.validUntil, 8), fixed(g.agreementDigest), optional(g.pqKeyId == null ? undefined : fixed(g.pqKeyId)))
}

const HISTORICAL_RAW_V4_CHECKOUT = 'CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3'

export function verifyAssetGrant(g: Grant, signature: string) {
  const raw = assetGrantDigest(g)
  const musician = StrKey.encodeEd25519PublicKey(fixed(g.musician))
  const legacyRaw =
    g.checkout === HISTORICAL_RAW_V4_CHECKOUT && (g.payeeMuxId != null || g.payee !== musician)
  const message = legacyRaw
    ? raw
    : hash(Buffer.from('Stellar Signed Message:\nStemProof: publish stem\n' + raw.toString('hex')))
  return /^[a-f0-9]{128}$/.test(signature) && Keypair.fromPublicKey(musician).verify(message, Buffer.from(signature, 'hex'))
}

export function assetOrderDigest(p: Purchase) {
  const asset = orderAsset(p).contractId
  return digest('order', fixed(p.networkId), StrKey.decodeContract(p.checkout), StrKey.decodeContract(asset),
    uint(0, 4), StrKey.decodeEd25519PublicKey(p.payer), fixed(p.orderId),
    ...p.items.map(x => digest('item', uint(x.slot, 1), assetGrantDigest({ ...p, ...x, asset }),
      fixed(x.terms), uint(x.price, 8), uint(x.grantedFlags, 2),
      optional(x.payeeMuxId == null ? undefined : uint(x.payeeMuxId, 8)),
      optional(x.pqKeyId == null ? undefined : fixed(x.pqKeyId))))).toString('hex')
}
