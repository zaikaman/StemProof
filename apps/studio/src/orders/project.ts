import { BindingError, checkRecipe } from '@stemproof/generated/stemproof.js'
import { StrKey, resolveProfile, type Context, type Policy, type Terms } from '@stemproof/stellar'

export type Source = { digest: string, frames: number }
export type Track = { inFrame: number, outFrame: number, startFrame: number, gainQ16: number, mute: boolean }
export type Arrangement = { masterFrames: number, tracks: Track[] }
export type Project = {
  orderId: string
  campaignId: string
  recipientId: string
  payer: string
  editor: string
  validFrom: string
  validUntil: string
  recipe: Arrangement | null
}

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(32)))

export function createProject(): Project {
  return {
    orderId: randomId(), campaignId: randomId(), recipientId: randomId(),
    payer: '', editor: '', validFrom: '', validUntil: '', recipe: null,
  }
}

export function originalMix(sources: Source[]): Arrangement {
  return {
    masterFrames: Math.max(...sources.map(s => s.frames)),
    tracks: sources.map(({frames}) => ({
      inFrame: 0, outFrame: frames, startFrame: 0, gainQ16: 65_536, mute: false,
    })),
  }
}

export function encodeRecipe(masterFrames: number, tracks: Track[], sources: Source[]): string {
  if (tracks.length !== 3 || sources.length !== 3) throw new Error('Select all three tracks.')
  const bytes = new Uint8Array(57)
  const view = new DataView(bytes.buffer)
  const field = (offset: number, n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error('Use whole, nonnegative frame and gain values.')
    view.setUint32(offset, n, false)
  }
  bytes[0] = 1 // renderer v1, original (kind 0)
  field(2, masterFrames)
  tracks.forEach((track, i) => {
    const pos = 6 + 17 * i
    field(pos, track.inFrame)
    field(pos + 4, track.outFrame)
    field(pos + 8, track.startFrame)
    field(pos + 12, track.gainQ16)
    if (typeof track.mute !== 'boolean') throw new Error('Invalid mute setting.')
    bytes[pos + 16] = Number(track.mute)
  })
  // Quotes supply the actual edit permissions later, before the order freezes.
  try {
    checkRecipe(bytes, Uint32Array.from(sources, s => s.frames), new Uint32Array([63, 63, 63]))
  } catch (error) {
    if (error instanceof BindingError) error.free()
    throw new Error('Each track must fit its source and the master. Check trim, start and gain.')
  }
  return hex(bytes)
}

export async function prepareProject(project: Project, sources: Source[], policy: Policy) {
  const { payer, orderId, campaignId, recipientId, editor, validFrom, validUntil, recipe } = project
  const id = (s: string) => /^[a-f0-9]{64}$/.test(s)
  if (![orderId, campaignId, recipientId, editor].every(id)) throw new Error('Use 64 lowercase hex digits for each ID and key.')
  if (!StrKey.isValidEd25519PublicKey(payer)) throw new Error('Enter a valid G account for the payer.')
  if (!policy.signers.some(s => s.role === 'editor' && s.publicKey === editor)) {
    throw new Error('Choose an editor independently enrolled in this policy.')
  }
  if (sources.length !== 3 || sources.some(s => !id(s.digest) || !Number.isInteger(s.frames) ||
    s.frames < 1 || s.frames > 1_440_000) || new Set(sources.map(s => s.digest)).size !== 3) {
    throw new Error('Choose three distinct, valid recordings.')
  }
  const time = (value: string) => /^(0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value) < (1n << 64n)
  if (!time(validFrom) || !time(validUntil) || BigInt(validUntil) <= BigInt(validFrom)) {
    throw new Error('The permitted use period must end after it starts.')
  }
  const profile = resolveProfile(policy.epoch)
  if (policy.protocol !== profile.protocol || policy.networkPassphrase !== profile.networkPassphrase ||
      policy.checkout !== profile.checkout || policy.nativeSac !== profile.nativeSac ||
      policy.deploymentWasmHash !== profile.deploymentWasmHash) {
    throw new Error('The policy does not match the enrolled testnet deployment.')
  }
  const { networkId } = profile
  const context: Context = { networkId, checkout: policy.checkout, nativeSac: policy.nativeSac, payer, orderId }
  const terms: Omit<Terms, 'salt' | 'agreement' | 'flags'> = {
    campaignId, recipientId, editor, useCode: 1, validFrom, validUntil,
    initialRecipe: recipe && encodeRecipe(recipe.masterFrames, recipe.tracks, sources),
  }
  return { context, terms }
}
