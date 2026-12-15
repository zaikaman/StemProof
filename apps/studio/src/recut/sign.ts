import { signEdition } from '../export/signEdition'
import { checkRecut } from './permissions'
import type { Original } from './open'
import type { Recut } from './session'

export async function signRecut(parent: Original, draft: Recut, key: File, password: string, current: () => boolean) {
  checkRecut(parent, draft)
  return signEdition(draft, key, password, current)
}
