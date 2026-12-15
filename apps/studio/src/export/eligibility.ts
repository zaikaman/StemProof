import { DeliveryContext, permissions } from '@stemproof/generated/stemproof.js'
import type { SignedOrder } from '@stemproof/stellar'
import { bytes } from '../offers/wire'

export type Mode = 'listening' | 'private' | 'backup'
export interface Manifest extends Pick<SignedOrder, 'purchase' | 'privateTerms'> {
  schema: 'stemproof/package/1'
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
    [brief, policy, validators].some((b) => b.length > 131072) ||
    proof.length > 20 * 1024 * 1024 ||
    sources.length !== 3 ||
    sources.some((s) => s.length > 2880000)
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
  return withEvidence(input, (context, ...args) => JSON.parse(context.inspect(...args)))
}
