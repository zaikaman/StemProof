import { editionDigest } from '@stemproof/generated/stemproof.js'
import { eligibility, type Decision } from '../export/eligibility'
import { bytes, hex, unhex } from '../export/wire'
import { decodeArrangement, encodeArrangement } from '../timeline/recipe'
import { cut, SIX_SECONDS } from './cut'
import { describe, equalBytes, inspect, type Original } from './open'
import type { Recut } from './session'

export function requirePermission(decision: Decision) {
  // Only the pending editor signature may be missing, including for private delivery.
  const blockers = decision.blockers.filter(row => row.reason !== 'BAD_EDITION_SIGNATURE')
  if (!decision.readyToSign || blockers.length) throw Error(describe(blockers) || 'Review the signed permissions.')
}

export function checkRecut(parent: Original, draft: Recut) {
  parent.unchanged()
  const original = inspect(parent.files)
  const { input, digest, revision: start } = draft
  const { manifest, proof } = input
  const signed = unhex(original.input.manifest.edition.recipe, 57)
  const expected = cut(decodeArrangement(signed), start, start + SIX_SECONDS)
  if (signed[1] !== 0 || manifest.edition.recipe !== hex(encodeArrangement(expected, 1)) ||
      digest !== hex(editionDigest(bytes(manifest))) || digest === original.context.editionDigest ||
      manifest.edition.transactionHash !== original.context.txHash ||
      !equalBytes(proof, original.input.proof) ||
      !equalBytes(draft.pcm, original.pcm.subarray(start * 4, (start + SIX_SECONDS) * 4)) ||
      !equalBytes(bytes(manifest.purchase), bytes(original.input.manifest.purchase)) ||
      !equalBytes(bytes(manifest.privateTerms), bytes(original.input.manifest.privateTerms)) ||
      !(['policy', 'brief', 'validators'] as const).every(k => equalBytes(input[k], parent.files[k])))
    throw Error('The recut or purchase changed. Verify the original again.')
  requirePermission(eligibility(input))
}
