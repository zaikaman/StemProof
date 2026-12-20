// Flush debounced editor writes before the wallet changes the active database.
const drafts = new Set<() => Promise<void>>()
let upload: (() => Promise<void>) | undefined

export function registerDraft(flush: () => Promise<void>) {
  drafts.add(flush)
  return () => { drafts.delete(flush) }
}

export function registerUpload(save: () => Promise<void>) {
  upload = save
  return () => { if (upload === save) upload = undefined }
}

export async function flushWorkspace() {
  const save = upload
  await Promise.all([...drafts].map(flush => flush()))
  if (!save || save !== upload || !navigator.onLine) return
  // A stalled connection must not prevent logout. The next login replays the local cache.
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([save(), new Promise<void>(done => { timeout = setTimeout(done, 5000) })])
  } finally {
    clearTimeout(timeout)
  }
}
