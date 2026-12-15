import { editionDigest, orderDigest, renderMix } from '@stemproof/generated/stemproof.js'
import { bytes, hex, unhex } from '../offers/wire'
import type { PurchaseSession } from '../timeline/Studio'
import type { TimelineStore } from '../timeline/store'
import type { MonoSource } from '../media/import'
import { encodeRecipe } from '../orders/project'
import { eligibility, type Inputs } from './eligibility'

export function prepare(
  paid: PurchaseSession,
  recordings: MonoSource[],
  store: TimelineStore,
  brief: Uint8Array,
  signature?: string,
) {
  const { order, trust, proof } = paid
  const { recipe, revision, render } = store.getState()
  const { purchase, privateTerms, txHash } = order
  if (
    !txHash ||
    !render ||
    render.revision !== revision ||
    hex(orderDigest(bytes(purchase))) !== order.digest
  )
    throw Error('Reopen the verified order and wait for the current preview.')
  const encoded = encodeRecipe(recipe.masterFrames, recipe.tracks, recordings)
  const sources = recordings.map((s) => s.pcm)
  const final = renderMix(unhex(encoded, 57), sources[0]!, sources[1]!, sources[2]!)
  const { hash } = JSON.parse(final.info)
  const pcm = final.takePcm()
  if (hash !== render.hash || render.pcm.length !== pcm.length || pcm.some((n, i) => n !== render.pcm[i]))
    throw Error('Preview changed. Render the current arrangement again.')
  // The edition digest excludes the signature field. Until signed, the all-zero
  // encoding fails signature verification and every writer stays locked.
  const input: Inputs = {
    brief,
    proof,
    sources,
    policy: trust.bytes,
    validators: trust.validators,
    manifest: {
      schema: 'stemproof/package/1',
      purchase,
      privateTerms,
      edition: {
        editor: privateTerms[0]!.editor,
        transactionHash: txHash,
        recipe: encoded,
        masterDigest: hash,
        signature: signature ?? '00'.repeat(64),
      },
    },
  }
  const digest = hex(editionDigest(bytes(input.manifest)))
  return { input, digest, revision, pcm, decision: eligibility(input) }
}
export type Prepared = ReturnType<typeof prepare>
