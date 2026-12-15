import { checkRecipe } from '@stemproof/generated/stemproof.js'
import { db } from '../orders/db'
import { unhex } from '../keys/keyfile'
import { encodeRecipe, type Arrangement, type Source } from '../orders/project'
import { decodeOriginal, type License } from './commands'

export function draftSession(profile: string, orderId: string, sources: Source[], license?: License) {
  const digests = sources.map((s) => s.digest)
  const key = JSON.stringify(['arrangement', profile, orderId, ...digests])
  let version = 0
  function validate(recipe: Arrangement) {
    const hex = encodeRecipe(recipe.masterFrames, recipe.tracks, sources)
    if (license) {
      checkRecipe(
        unhex(hex),
        Uint32Array.from(sources, (s) => s.frames),
        Uint32Array.from(license.flags),
      )
      const fixed = license.fixed
      if (fixed && hex !== encodeRecipe(fixed.masterFrames, fixed.tracks, sources))
        throw Error('Original arrangement changed.')
    }
    return hex
  }
  return {
    async load() {
      const row = await db.projects.get(key)
      if (!row) return
      version = row.updatedAt
      const data = row.data as { schema: string; recipe: string; digests: string[]; orderId: string }
      if (
        data.schema !== 'stemproof/arrangement/1' ||
        data.orderId !== orderId ||
        JSON.stringify(data.digests) !== JSON.stringify(digests)
      )
        throw Error('Draft association changed.')
      const r = decodeOriginal(data.recipe)
      validate(r)
      return r
    },
    async save(value: Arrangement, onSave?: () => Promise<void>) {
      const data = { schema: 'stemproof/arrangement/1', recipe: validate(value), digests, orderId }
      version = await db.transaction('rw', db.projects, db.orders, async () => {
        if (((await db.projects.get(key))?.updatedAt ?? 0) !== version)
          throw Error('Draft changed in another tab. Reopen the project.')
        const updatedAt = Math.max(Date.now(), version + 1)
        await db.projects.put({ key, profile, updatedAt, data })
        await onSave?.()
        return updatedAt
      })
    },
  }
}
