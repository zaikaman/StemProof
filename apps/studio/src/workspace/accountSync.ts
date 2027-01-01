import { liveQuery } from 'dexie'
import type { PayoutWallet } from '@stemproof/stellar'
import { getStoredTheme } from '@stemproof/ui'
import { db as mixes } from '../catalog/mixRecovery'
import { connectCloud, conflict, type RemoteFile } from './cloudFiles'
import { decryptBackup, encryptBackup } from './recoveryExport'
import { activate, audioIds, cache, fetchRecording, fingerprint, offerGuest, hydrate,
  recording, snapshot, type Cache, type Snapshot } from './accountCache'
import { purchases, recoverPurchases, savePurchases, type Backups } from './accountOrders'

type Manifest = {
  revision: number
  data: Snapshot
  audio: Record<string, RemoteFile>
  orders: Backups
}
type Pending = { revision: number; hash: string }
type Pointer = { scope: string; revision: number; original: string; pending?: Pending }
type Options = { ask: (summary: string) => Promise<boolean>; resolve?: 'local' | 'remote' }
export type Session = {
  supervisor: import('./cloudFiles').Cloud['supervisor']
  agentPay: import('./cloudFiles').Cloud['agentPay']
  owner: string
  stop(): void
  save(): Promise<void>
}
const format = 'stemproof-workspace/1'
export const saved = 'Saved to account'
export const message = (error: unknown) => error instanceof Error ? error.message : 'Could not sync. Try again.'
export const chooseCopy = 'Both copies changed. Choose which projects, versions and favorites to keep. Purchases are merged.'
const projectHash = ({ prefs: _prefs, ...data }: Snapshot) => fingerprint(data)

async function cachesExist(scope: string) {
  const names = (await indexedDB.databases()).map(row => row.name)
  return names.includes('stemproof-standing' + scope) && names.includes('stemproof-multitrack' + scope)
}

async function dispose(target: Cache) {
  target.multi.close()
  target.catalog.close()
}
async function discard(target: Cache) {
  await dispose(target)
  await target.catalog.delete()
  indexedDB.deleteDatabase(target.multi.name)
  for (const key of Object.keys(localStorage)) if (key.startsWith(target.scope + 'stemproof-review-')) localStorage.removeItem(key)
}

export async function openAccount(wallet: PayoutWallet, options: Options,
  report: (value: string) => void, signal: AbortSignal): Promise<Session> {
  const owner = wallet.account
  const pointerKey = 'stemproof-account-' + owner
  const guestPrefs = { theme: getStoredTheme(), catalog: localStorage.getItem('sp-catalog-view') ?? 'covers' }
  const cloud = await connectCloud(wallet, signal)
  const password = cloud.workspaceKey
  const importKey = 'stemproof-import-' + owner
  let target: Cache | undefined
  let staged = false
  let release: (() => void) | undefined
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', cloud.close, { once: true })
    // Hold the local cache exclusively while another tab may be switching or restoring it.
    await new Promise<void>((resolve, reject) => {
      void navigator.locks.request(pointerKey, { ifAvailable: true }, lock => {
        if (!lock) return reject(Error('This wallet is already open in another tab. Close that tab and retry.'))
        return new Promise<void>(unlock => { release = unlock; resolve() })
      }).catch(reject)
    })
    const remote = await cloud.read()
    let revision = remote.revision
    let manifest: Manifest | undefined
    if (remote.envelope) {
      manifest = await decryptBackup(new File([remote.envelope], 'workspace'), password, owner, format) as Manifest
      if (manifest.revision !== revision || !manifest.data || !manifest.orders || !manifest.audio)
        throw Error('Incomplete account copy. Check your connection.')
    } else if (revision !== 0) throw Error('Missing account copy.')
    const prior = JSON.parse(localStorage.getItem(pointerKey) ?? 'null') as Pointer | null
    if (prior && !/^:[a-f0-9-]{36}$/.test(prior.scope))
      throw Error('Account revision unavailable. Keep your local backup.')
    const ahead = Boolean(prior && prior.revision > revision)
    const validPending = prior?.pending &&
      Number.isSafeInteger(prior.pending.revision) &&
      typeof prior.pending.hash === 'string' &&
      /^[a-f0-9]{64}$/.test(prior.pending.hash)
      ? prior.pending
      : undefined
    let data: Snapshot
    let baseOriginal = prior?.original ?? ''
    if (prior && await cachesExist(prior.scope)) {
      target = await cache(prior.scope)
      data = await snapshot(target)
      const localHash = await projectHash(data)
      const remoteHash = manifest ? await projectHash(manifest.data) : undefined
      const localChanged = localHash !== prior.original
      // Closing the tab while a save finishes on the server leaves localStorage behind remote.revision.
      const matchedRemote = !ahead && remoteHash !== undefined && localHash === remoteHash
      const pendingMatches = Boolean(
        !ahead && validPending && validPending.revision === revision && remoteHash !== undefined && validPending.hash === remoteHash,
      )
      const selfCommitted = !ahead && localChanged && (matchedRemote || pendingMatches)
      if (prior.revision !== revision && (ahead || (localChanged && !selfCommitted)) && !options.resolve) {
        throw Error(chooseCopy)
      }
      if (prior.revision !== revision && (options.resolve === 'remote' || (!ahead && !localChanged && !matchedRemote))) {
        await dispose(target)
        target = undefined
        baseOriginal = ''
      } else if (selfCommitted && remoteHash !== undefined) {
        baseOriginal = remoteHash
      }
    } else if (ahead && options.resolve !== 'remote') {
      throw Error('Account revision unavailable. Keep your local backup.')
    }
    if (!target) {
      target = await cache(':' + crypto.randomUUID())
      staged = true
      if (manifest) {
        await hydrate(target, manifest.data, id => fetchRecording(cloud, manifest!.audio, id))
      }
    }
    signal.throwIfAborted()
    const offered = !localStorage.getItem(importKey) && await offerGuest(target, options.ask)
    signal.throwIfAborted()
    const local = target
    const prefs = manifest?.data.prefs ?? guestPrefs
    if (manifest) await recoverPurchases(cloud, password, owner, manifest.orders)
    let previous = manifest ? await fingerprint(manifest.data) : ''
    let stopped = false
    let running: Promise<void> | undefined
    let pending = false
    let retryDelay = 2000
    let timer: ReturnType<typeof setTimeout> | undefined
    async function commit(initial = false) {
      const data = await snapshot(local)
      if (initial) data.prefs = prefs
      const rows = await purchases(owner)
      const orders = await savePurchases(cloud, password, manifest?.orders ?? {}, rows)
      const hash = await fingerprint(data)
      let committedHash: string | undefined
      if (hash !== previous || Object.keys(orders).some(key => orders[key] !== manifest?.orders[key])) {
        report('Saving…')
        const audio: Manifest['audio'] = {}
        const pendingAudio = [...audioIds(data)].filter((id) => {
          const name = 'pcm/' + id
          const cached = manifest?.audio[name]
          if (cached) audio[name] = cached
          return !cached
        })
        let nextAudio = 0
        await Promise.all(
          Array.from({ length: Math.min(3, pendingAudio.length) }, async () => {
            while (nextAudio < pendingAudio.length) {
              const id = pendingAudio[nextAudio++]!
              const name = 'pcm/' + id
              audio[name] = await cloud.upload(name, await recording(local, id))
            }
          }),
        )
        const next = { revision: revision + 1, data, audio, orders }
        const envelope = await encryptBackup(owner, password, next, format)
        const nextHash = await projectHash(data)
        if (!staged && !stopped && !signal.aborted) {
          const pendingPointer: Pointer = {
            scope: local.scope,
            revision,
            original: baseOriginal,
            pending: { revision: next.revision, hash: nextHash },
          }
          localStorage.setItem(pointerKey, JSON.stringify(pendingPointer))
        }
        await cloud.write(revision, await envelope.text(), [...Object.values(audio), ...Object.values(orders)])
        manifest = next
        revision++
        previous = hash
        baseOriginal = nextHash
        committedHash = nextHash
      }
      if (stopped || signal.aborted) return
      const original = committedHash ?? await projectHash(data)
      const pointer: Pointer = { scope: local.scope, revision, original }
      if (stopped || signal.aborted) return
      localStorage.setItem(pointerKey, JSON.stringify(pointer))
      baseOriginal = original
      staged = false
    }
    await commit(true)
    signal.throwIfAborted()
    if (offered) localStorage.setItem(importKey, '1')
    activate(local, prefs)
    if (prior && prior.scope !== local.scope) void cache(prior.scope).then(discard).catch(() => {})
    function schedule() {
      if (stopped) return
      pending = true
      report(navigator.onLine ? 'Saving…' : 'Offline. Changes saved on this device.')
      clearTimeout(timer)
      timer = setTimeout(save, 1200)
    }
    async function save(): Promise<void> {
      if (running) {
        await running
        if (stopped) return
        return save()
      }
      if (stopped) return
      running = writeChanges()
      try { await running } finally { running = undefined }
    }
    async function writeChanges() {
      pending = false
      clearTimeout(timer)
      try {
        if (!navigator.onLine) throw Error('Offline. Changes saved on this device.')
        await commit()
        if (!pending && await cloud.revision() !== revision) throw Error(conflict)
        retryDelay = 2000
        if (!stopped && !pending) report(saved)
      } catch (error) {
        if (!stopped) report(message(error))
        if (message(error) === conflict) pending = false
        else if (!stopped && navigator.onLine && (error instanceof TypeError ||
          error instanceof DOMException && error.name === 'TimeoutError' ||
          message(error).startsWith('Account storage unavailable'))) {
          report('Saved locally. Retrying…')
          timer = setTimeout(save, retryDelay)
          retryDelay = Math.min(retryDelay * 2, 60000)
        }
      } finally {
        if (pending) schedule()
      }
    }
    const catalog = local.catalog
    let first = true
    const sub = liveQuery(() => Promise.all([
      catalog.favorites.toArray(), catalog.collections.toArray(),
      mixes.orders.where('account').equals(owner).toArray(),
    ]).then(() => true)).subscribe({ next: () => {
      if (!first) schedule()
      first = false
    }, error: () => report('Sync paused. Reload to reconnect.') })
    const events = ['stemproof-mix-saved', 'stemproof-preferences', 'online']
    for (const name of events) window.addEventListener(name, schedule)
    report(saved)
    return {
      owner, save, supervisor: cloud.supervisor, agentPay: cloud.agentPay,
      stop() {
        stopped = true
        clearTimeout(timer)
        sub.unsubscribe()
        for (const name of events) window.removeEventListener(name, schedule)
        activate(undefined, guestPrefs)
        cloud.close()
        release?.()
        void dispose(local)
      },
    }
  } catch (error) {
    if (target) await (staged ? discard(target) : dispose(target)).catch(() => {})
    release?.()
    cloud.close()
    throw error
  }
}
