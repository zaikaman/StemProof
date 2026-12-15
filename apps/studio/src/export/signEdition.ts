import { editionDigest, verifySignature } from '@stemproof/generated/stemproof.js'
import { unlock } from '../keys/session'
import { parseKeyFile, MAX_FILE_BYTES } from '../keys/keyfile'
import { bytes, hex, unhex } from '../offers/wire'
import { eligibility } from './eligibility'
import type { Prepared } from './prepare'

export async function signEdition(prepared: Prepared, file: File, password: string, current: () => boolean) {
  const { digest, input } = prepared
  return signDigest(digest, input.manifest.edition.editor, file, password, () => {
    if (!current() || hex(editionDigest(bytes(input.manifest))) !== digest || !eligibility(input).readyToSign)
      throw Error('The arrangement or delivery inputs changed. Review the current master again.')
  })
}

export async function signDigest(
  digest: string,
  editor: string,
  file: File,
  password: string,
  confirm: () => void,
) {
  if (file.size > MAX_FILE_BYTES) throw Error('Choose an encrypted editor key under 4 KiB.')
  const key = parseKeyFile(new Uint8Array(await file.arrayBuffer()))
  const session = await unlock(key, 'editor', password, editor)
  try {
    confirm()
    const signature = await session.sign(unhex(digest))
    confirm()
    if (!verifySignature(unhex(editor), unhex(digest), signature))
      throw Error('Editor signature failed verification.')
    return hex(signature)
  } finally {
    session.lock()
  }
}
