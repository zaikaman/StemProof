import { write } from '../export/validate'
import { equalBytes, inspect, type Original } from './open'
import { checkRecut } from './permissions'
import type { Recut } from './session'

export function saveRecut(parent: Original, draft: Recut, signature: string) {
  checkRecut(parent, draft)
  const { manifest } = draft.input
  const input = {
    ...draft.input,
    manifest: { ...manifest, edition: { ...manifest.edition, signature } },
  }
  // Each writer verifies the full signature, permissions, sources and settlement.
  const wav = write(input, 'private')
  const backup = write(input, 'backup')
  const listening = write(input, 'listening')
  const { brief, policy, validators } = input
  const trust = { brief, policy, validators }
  for (const files of [{ wav }, { wav: listening, backup }]) {
    const { context, pcm, input: checked } = inspect({ ...files, ...trust })
    if (context.editionDigest !== draft.digest || context.purchasedAt !== parent.context.purchasedAt ||
        context.txHash !== parent.context.txHash || !equalBytes(checked.proof, parent.input.proof) ||
        !equalBytes(pcm, draft.pcm)) throw Error('Independent review did not reproduce this recut.')
  }
  parent.unchanged()
  return { private: wav, backup, listening }
}
