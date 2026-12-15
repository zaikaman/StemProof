import { editionDigest, renderMix } from '@stemproof/generated/stemproof.js'
import { bytes, hex } from '../offers/wire'
import { encodeArrangement } from '../timeline/recipe'
import { eligibility } from '../export/eligibility'
import { cut, SIX_SECONDS } from './cut'
import { equalBytes, type Original } from './open'
import { requirePermission } from './permissions'

export function prepareRecut(parent: Original, start: number) {
  const recipe = cut(parent.recipe, start, start + SIX_SECONDS)
  const encoded = encodeArrangement(recipe, 1)
  const input = structuredClone(parent.input)
  const [a, b, c] = input.sources
  const mix = renderMix(encoded, a!, b!, c!)
  const { hash, signals, clipped } = JSON.parse(mix.info) as { hash: string; signals: string[]; clipped: number }
  const pcm = mix.takePcm()
  if (!equalBytes(pcm, parent.pcm.subarray(start * 4, (start + SIX_SECONDS) * 4)))
    throw Error('The new render differs from the selected audio.')
  input.manifest.edition = {
    ...parent.input.manifest.edition, recipe: hex(encoded), masterDigest: hash, signature: '00'.repeat(64),
  }
  const digest = hex(editionDigest(bytes(input.manifest)))
  const decision = eligibility(input)
  requirePermission(decision)
  return { digest, decision, input, pcm, revision: start, recipe, signals, clipped }
}
export type Recut = ReturnType<typeof prepareRecut>
