import { Buffer } from 'buffer'
import { Keypair } from '@stellar/stellar-sdk'
import { ARRANGEMENT } from './deployment.ts'
import type { PermissionRequest, Proposal } from './permission.ts'

export type Binding = { point: string; signature: string }
export type Device = { binding: Binding; secret: CryptoKey }
export type Channel = { buyerKey: Binding; artistKey: Binding }
export type SealedRequest = Channel & {
  stemId: string
  campaignId: string
  recipientId: string
  proposal: { validUntil: string; confidentialMode: boolean }
  ciphertext: string
}
export type SealedResponse = {
  ciphertext: string
  confidentialMode: boolean
  countered: boolean
  digest: string
}

const curve = { name: 'ECDH', namedCurve: 'P-256' }
const domain = ['StemProof/negotiation/1', ARRANGEMENT.networkId, ARRANGEMENT.checkout]
const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))
const hash = async (v: unknown) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', encode(v))).toString('hex')
const statement = (wallet: string, point: string) =>
  [...domain, 'Authorize private offers on this device', wallet, point].join('\n')

export function authentic(wallet: string, binding: Binding) {
  try {
    return (
      /^04[a-f0-9]{128}$/.test(binding.point) &&
      /^[a-f0-9]{128}$/.test(binding.signature) &&
      Keypair.fromPublicKey(wallet).verifyMessage(
        Buffer.from(statement(wallet, binding.point)),
        Buffer.from(binding.signature, 'hex'),
      )
    )
  } catch {
    return false
  }
}

export async function newDevice(wallet: string, sign: (message: string) => Promise<string>): Promise<Device> {
  const pair = await crypto.subtle.generateKey(curve, false, ['deriveKey'])
  const point = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('hex')
  const binding = { point, signature: await sign(statement(wallet, point)) }
  if (!authentic(wallet, binding)) throw Error('The wallet did not authorize this inbox key.')
  return { binding, secret: pair.privateKey }
}

export async function channel(device: Device, buyer: string, artist: string, keys: Channel) {
  const { buyerKey, artistKey } = keys
  if (buyer === artist || !authentic(buyer, buyerKey) || !authentic(artist, artistKey))
    throw Error('Unverified negotiation keys.')
  const own = device.binding.point
  if (own !== buyerKey.point && own !== artistKey.point)
    throw Error('Open the inbox on the device that signed these terms.')
  const point = own === buyerKey.point ? artistKey.point : buyerKey.point
  const peer = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(Buffer.from(point, 'hex')),
    curve,
    false,
    [],
  )
  const key = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: peer },
    device.secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  const aad = (meta: unknown) => encode([...domain, buyer, artist, buyerKey.point, artistKey.point, meta])
  async function seal(data: unknown, meta: unknown) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad(meta) },
      key,
      encode(data),
    )
    return Buffer.concat([iv, new Uint8Array(ciphertext)]).toString('base64')
  }
  async function open(ciphertext: string, meta: unknown) {
    const bytes = new Uint8Array(Buffer.from(ciphertext, 'base64'))
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: aad(meta) },
      key,
      bytes.slice(12),
    )
    return JSON.parse(new TextDecoder().decode(plain))
  }
  const requestMeta = (r: Omit<SealedRequest, 'ciphertext'>) => [
    'request',
    r.stemId,
    r.campaignId,
    r.recipientId,
    r.proposal.validUntil,
    r.proposal.confidentialMode,
  ]
  const replyMeta = (id: string, r: SealedRequest, offer: Omit<SealedResponse, 'ciphertext'>) => [
    'reply',
    id,
    r.ciphertext,
    offer.digest,
    offer.confidentialMode,
    offer.countered,
  ]
  return {
    async request(r: PermissionRequest): Promise<SealedRequest> {
      // Only opaque duplicate-detection tags, expiry and settlement mode leave the browser.
      const header = {
        buyerKey,
        artistKey,
        stemId: r.stemId,
        campaignId: await hash([buyer, artist, r.stemId, r.campaignId]),
        recipientId: await hash([buyer, artist, r.stemId, r.recipientId]),
        proposal: { validUntil: r.proposal.validUntil, confidentialMode: !!r.proposal.confidentialMode },
      }
      return { ...header, ciphertext: await seal(r, requestMeta(header)) }
    },
    async read(r: SealedRequest): Promise<PermissionRequest> {
      const value = (await open(r.ciphertext, requestMeta(r))) as PermissionRequest
      if (
        value.stemId !== r.stemId ||
        value.proposal.validUntil !== r.proposal.validUntil ||
        !!value.proposal.confidentialMode !== r.proposal.confidentialMode
      )
        throw Error('Invalid negotiation scope.')
      return value
    },
    async reply(
      id: string,
      r: SealedRequest,
      proposal: Proposal,
      digest: string,
      countered: boolean,
    ): Promise<SealedResponse> {
      const header = { digest, countered, confidentialMode: !!proposal.confidentialMode }
      return { ...header, ciphertext: await seal(proposal, replyMeta(id, r, header)) }
    },
    async readReply(id: string, r: SealedRequest, response: SealedResponse): Promise<Proposal> {
      const value = (await open(response.ciphertext, replyMeta(id, r, response))) as Proposal
      if (!!value.confidentialMode !== response.confidentialMode) throw Error('Settlement mode changed.')
      return value
    },
  }
}
