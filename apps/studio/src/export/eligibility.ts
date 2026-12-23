import { limits } from '../../../../packages/protocolLimits.ts'
import { MAX_FRAMES } from '../timeline/units'
import { DeliveryContext, permissions, renderMix } from '@stemproof/generated/stemproof.js'
import type { SignedOrder } from '@stemproof/stellar'
import { decodeArrangement, encodeArrangement } from '../timeline/recipe'
import { bytes, unhex } from '../export/wire'

export type Mode = 'listening' | 'private' | 'backup'
export interface Manifest extends Pick<SignedOrder, 'purchase' | 'privateTerms'> {
  schema: 'stemproof/manifest/2'
  edition: {
    transactionHash: string
    editor: string
    recipe: string
    masterDigest: string
    signature: string
  }
}
export interface Inputs {
  manifest: Manifest
  sources: Uint8Array[]
  brief: Uint8Array
  policy: Uint8Array
  validators: Uint8Array
  proof: Uint8Array
}
type Finding = { status: string; target: string; reason: string; detail: string }
export type Decision = Record<Mode, boolean> & { readyToSign: boolean; blockers: Finding[] }

// Rights alone explain a draft. Never use these flags to authorize an export.
export function rights(manifest: Manifest, frames: number[]) {
  const check = (mode: Mode): Finding[] =>
    JSON.parse(permissions(bytes(manifest), Uint32Array.from(frames), mode))
  const blockers = check('private').filter((f) => f.status !== 'pass')
  return {
    listening: check('listening').every((f) => f.status === 'pass'),
    private: !blockers.length,
    backup: check('backup').every((f) => f.status === 'pass'),
    blockers,
  }
}
export function withEvidence<T>(
  input: Inputs,
  run: (context: DeliveryContext, manifest: Uint8Array, a: Uint8Array, b: Uint8Array, c: Uint8Array) => T,
) {
  const { brief, policy, validators, proof, sources, manifest } = input
  if (
    [brief, policy, validators].some((b) => b.length > limits.record) ||
    proof.length > limits.proof ||
    sources.length !== 3 ||
    sources.some((s) => s.length > MAX_FRAMES * 2)
  )
    throw Error('Delivery input exceeds the v1 limits.')
  const context = new DeliveryContext(brief, policy, validators, proof)
  try {
    return run(context, bytes(manifest), sources[0]!, sources[1]!, sources[2]!)
  } finally {
    context.free()
  }
}
export function eligibility(input: Inputs): Decision {
  const decision: Decision = withEvidence(input, (context, ...args) => JSON.parse(context.inspect(...args)))
  // A listening file has no embedded evidence, but a solo can still disclose
  // the recording. Compare actual renderer output, including cancellation.
  if (
    decision.readyToSign &&
    decision.blockers.some((f) => f.reason !== 'BAD_EDITION_SIGNATURE') &&
    isolatedSource(input)
  ) {
    decision.listening = decision.readyToSign = false
    decision.blockers.push({
      status: 'fail',
      target: 'edition',
      reason: 'ISOLATED_SOURCE',
      detail: 'This mix isolates one recording. Obtain handoff permission or change the mix.',
    })
  }
  return decision
}

export function isolatedSource({ manifest, sources }: Inputs) {
  const encoded = unhex(manifest.edition.recipe, 57)
  const recipe = decodeArrangement(encoded)
  const render = (bytes: Uint8Array) => renderMix(bytes, sources[0]!, sources[1]!, sources[2]!).takePcm()
  const mix = render(encoded)
  return recipe.tracks.some((track, index) => {
    if (track.mute || !track.gainQ16) return false
    const tracks = recipe.tracks.map((t, i) => ({ ...t, mute: i !== index }))
    const solo = render(encodeArrangement({ ...recipe, tracks }, encoded[1] as 0 | 1))
    return solo.every((value, i) => value === mix[i])
  })
}
