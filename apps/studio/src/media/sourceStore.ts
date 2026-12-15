import { monoWav } from '@stemproof/generated/stemproof.js'
import type { SignedOrder } from '@stemproof/stellar'
import { db } from '../orders/db'
import { importMonoFile, type MonoSource } from './import'

// Store PCM only. A bad import must never replace a prior good recording.
export async function storeSource(file: File, expectedDigest?: string): Promise<MonoSource> {
  const source = await importMonoFile(file, expectedDigest)
  const { digest, frames, pcm } = source
  await db.sources.put({ digest, frames, blob: new Blob([pcm]) })
  return source
}

export function attachGrant(order: SignedOrder, slot:number, file:File) {
  const item = order.purchase.items[slot]
  if (!item || item.slot !== slot) throw Error('Select a valid order slot.')
  return storeSource(file,item.source)
}

export function loadGrants(order: SignedOrder) {
  return Promise.all(order.purchase.items.map(async item => {
    try { return await loadSource(item.source) } catch { return null }
  }))
}

export async function loadSource(digest: string): Promise<MonoSource> {
  const row = await db.sources.get(digest)
  if (!row || !Number.isInteger(row.frames) || row.frames < 1 || row.frames > 1_440_000 ||
      row.blob.size !== row.frames * 2) {
    throw new Error('Missing or invalid local recording. Reattach the matching WAV.')
  }
  const wav = monoWav(new Uint8Array(await row.blob.arrayBuffer()))
  return importMonoFile(new File([wav.slice()], 'source.wav', { type: 'audio/wav' }), digest)
}
