// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { PayoutWallet } from '@stemproof/stellar'
import type { Snapshot } from './accountCache'

const controls = vi.hoisted(() => ({
  connectCloud: vi.fn(),
  decryptBackup: vi.fn(),
  encryptBackup: vi.fn(),
  offerGuest: vi.fn(),
  manifest: undefined as unknown,
}))

vi.mock('./cloudFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cloudFiles')>()),
  connectCloud: controls.connectCloud,
}))
vi.mock('./recoveryExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./recoveryExport')>()),
  decryptBackup: controls.decryptBackup,
  encryptBackup: controls.encryptBackup,
}))
vi.mock('./accountCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./accountCache')>()),
  offerGuest: controls.offerGuest,
}))

import { chooseCopy, message, openAccount, saved } from './accountSync'
import { conflict } from './cloudFiles'
import { cache, fingerprint, snapshot } from './accountCache'
import { db } from '../orders/db'
import { db as mixDb } from '../catalog/mixRecovery'
import { committed, type Stored } from '../timeline/projects'

const owner = 'G' + 'B'.repeat(55)
const wallet = { account: owner } as PayoutWallet
const connections: Array<{ close(): void }> = []

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const connection of connections.splice(0)) connection.close()
})

beforeEach(async () => {
  localStorage.clear()
  controls.connectCloud.mockReset()
  controls.decryptBackup.mockReset()
  controls.encryptBackup.mockReset()
  controls.offerGuest.mockReset()
  controls.offerGuest.mockResolvedValue(false)
  controls.decryptBackup.mockImplementation(async () => controls.manifest)
  controls.encryptBackup.mockImplementation(async (_account: string, _password: string, payload: unknown) =>
    new Blob([JSON.stringify(payload)], { type: 'application/json' }),
  )
  await db.orders.clear()
  await mixDb.orders.clear()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: vi.fn() } })
  allowLock()
})

function allowLock() {
  ;(navigator.locks.request as ReturnType<typeof vi.fn>).mockImplementation(
    async (_name: string, _options: unknown, callback: (lock: object | null) => Promise<void> | void) => {
      const result = callback({ name: 'lock' })
      return new Promise<void>((resolve) => {
        if (result && typeof result.then === 'function') void result.then(() => resolve())
        else resolve()
      })
    },
  )
}

function setLockDenied() {
  ;(navigator.locks.request as ReturnType<typeof vi.fn>).mockImplementation(
    async (_name: string, _options: unknown, callback: (lock: object | null) => Promise<void> | void) => callback(null),
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

function makeCloud(options: {
  revision?: number
  envelope?: string | null
  write?: (revision: number, envelope: string, files: unknown[]) => Promise<void>
  revisionAfter?: () => number
} = {}) {
  const calls = { writes: [] as Array<{ revision: number; envelope: string; files: unknown[] }>, closes: 0, uploads: 0, downloads: 0 }
  const cloud = {
    workspaceKey: 'k'.repeat(64),
    supervisor: vi.fn(() => new Response(null, { status: 204 })),
    close: () => {
      calls.closes++
    },
    read: vi.fn(async () => ({ revision: options.revision ?? 0, envelope: options.envelope ?? null })),
    write: vi.fn(async (revision: number, envelope: string, files: unknown[]) => {
      calls.writes.push({ revision, envelope, files })
      await options.write?.(revision, envelope, files)
    }),
    revision: vi.fn(async () => options.revisionAfter?.() ?? options.revision ?? 0),
    upload: vi.fn(async (_name: string, bytes: Uint8Array) => {
      calls.uploads++
      return { parts: ['part'], bytes: bytes.length, secret: 'secret' }
    }),
    download: vi.fn(async () => {
      calls.downloads++
      return new Uint8Array([1])
    }),
  }
  return { cloud, calls }
}

async function makeCache(scope: string) {
  const target = await cache(scope)
  connections.push(target.catalog, target.multi)
  await target.catalog.favorites.put({ stemId: 'favorite-' + scope, addedAt: 1 })
  const sourceId = 'source-' + scope
  const mix: Stored = {
    id: 'mix-' + scope,
    name: 'Mix',
    selected: 0,
    licensing: { client: '', campaign: '' },
    session: { sources: [{ id: sourceId, name: 'take.wav', frames: 8, channels: 1 }], tracks: [], clips: [] },
    parent: '',
    revision: 1,
    updated: 100,
  }
  const tx = target.multi.transaction(['mixes', 'audio'], 'readwrite')
  tx.objectStore('mixes').put(mix)
  tx.objectStore('audio').put(new Uint8Array([1, 2, 3]), sourceId)
  await committed(tx)
  const data = await snapshot(target)
  const { prefs: _prefs, ...projects } = data
  return { scope, original: await fingerprint(projects), data, sourceId }
}

test('new account saves, schedules, retries, reports conflicts and stops cleanly', async () => {
  const { cloud, calls } = makeCloud({ revision: 0, envelope: null })
  let remoteRevision = 0
  cloud.revision.mockImplementation(async () => remoteRevision)
  let failWrite: unknown
  const gate = deferred<void>()
  let blockWrite = false
  cloud.write.mockImplementation(async (revision: number, envelope: string, files: unknown[]) => {
    calls.writes.push({ revision, envelope, files })
    if (failWrite) {
      const error = failWrite
      failWrite = undefined
      throw error
    }
    if (blockWrite) await gate.promise
    remoteRevision++
  })
  controls.connectCloud.mockResolvedValue(cloud)
  controls.offerGuest.mockResolvedValue(true)
  const reports: string[] = []
  const session = await openAccount(wallet, { ask: async () => true }, (value) => reports.push(value), new AbortController().signal)
  expect(session.owner).toBe(owner)
  expect(calls.writes).toHaveLength(1)
  expect(calls.writes[0]!.revision).toBe(0)
  expect(JSON.parse(localStorage.getItem('stemproof-account-' + owner)!)).toMatchObject({ revision: 1 })
  expect(localStorage.getItem('stemproof-import-' + owner)).toBe('1')
  expect(reports).toContain('Saved to account')
  await session.supervisor('', new AbortController().signal, 'session')
  expect(cloud.supervisor).toHaveBeenCalledOnce()

  // A save without changes keeps the saved state.
  await session.save()
  expect(calls.writes).toHaveLength(1)

  // A remote revision mismatch reports the conflict without retrying.
  remoteRevision = 99
  await session.save()
  expect(reports).toContain(conflict)
  remoteRevision = 1

  // An offline change reports the offline copy and does not retry immediately.
  localStorage.setItem('sp-catalog-view', 'list')
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await session.save()
  expect(reports.some((line) => line.startsWith('Offline'))).toBe(true)
  online.mockRestore()

  // A network failure retries; a second concurrent save waits for the first.
  failWrite = new TypeError('network down')
  await session.save()
  expect(reports).toContain('Saved locally. Retrying…')
  blockWrite = true
  const first = session.save()
  await tick()
  const second = session.save()
  gate.resolve()
  await Promise.all([first, second])
  blockWrite = false
  expect(calls.writes.length).toBeGreaterThanOrEqual(3)
  expect(reports).toContain(saved)

  // Window events debounce a save; stopping clears the timer and releases the lock.
  window.dispatchEvent(new Event('stemproof-mix-saved'))
  expect(reports).toContain('Saving…')
  session.stop()
  expect(calls.closes).toBe(1)
  await session.save()
  expect(localStorage.getItem('sp-catalog-view')).not.toBe('list')
})

test('existing cache reuses local data, uploads audio and resolves new revisions', async () => {
  const scope = ':' + crypto.randomUUID()
  const existing = await makeCache(scope)
  for (const connection of connections.splice(0)) connection.close()
  localStorage.setItem('stemproof-account-' + owner, JSON.stringify({ scope, revision: 1, original: 'old' }))
  const manifestData: Snapshot = {
    favorites: [], collections: [], mixes: [], reviews: [],
    prefs: { theme: 'light', catalog: 'covers' },
  }
  controls.manifest = { revision: 1, data: manifestData, audio: {}, orders: {} }
  let remoteRevision = 1
  const { cloud, calls } = makeCloud({ revision: 1, envelope: 'envelope' })
  cloud.revision.mockImplementation(async () => remoteRevision)
  cloud.write.mockImplementation(async (revision: number) => {
    calls.writes.push({ revision, envelope: '', files: [] })
    remoteRevision++
  })
  controls.connectCloud.mockResolvedValue(cloud)
  const session = await openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal)
  expect(calls.uploads).toBe(1)
  expect(calls.writes.length).toBe(1)
  expect(calls.writes[0]!.revision).toBe(1)
  expect(JSON.parse(localStorage.getItem('stemproof-account-' + owner)!)).toMatchObject({ revision: 2, scope })
  void existing
  session.stop()
})

test('conflicting remote copy requires a choice; remote resolution imports and discards the old cache', async () => {
  const oldScope = ':' + crypto.randomUUID()
  await makeCache(oldScope)
  for (const connection of connections.splice(0)) connection.close()
  localStorage.setItem(oldScope + 'stemproof-review-read-' + crypto.randomUUID(), 'old-review')
  localStorage.setItem('stemproof-account-' + owner, JSON.stringify({ scope: oldScope, revision: 1, original: 'changed' }))
  const manifestData: Snapshot = {
    favorites: [], collections: [], mixes: [], reviews: [],
    prefs: { theme: 'light', catalog: 'covers' },
  }
  controls.manifest = { revision: 2, data: manifestData, audio: {}, orders: {} }
  const { cloud, calls } = makeCloud({ revision: 2, envelope: 'envelope' })
  cloud.revision.mockImplementation(async () => 2)
  controls.connectCloud.mockResolvedValue(cloud)

  await expect(openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal))
    .rejects.toThrow(chooseCopy)
  expect(calls.closes).toBe(1)

  const session = await openAccount(wallet, { ask: async () => false, resolve: 'remote' }, () => {}, new AbortController().signal)
  await tick(80)
  expect(JSON.parse(localStorage.getItem('stemproof-account-' + owner)!)).toMatchObject({ revision: 2 })
  expect(Object.keys(localStorage).some((key) => key.startsWith(oldScope + 'stemproof-review-'))).toBe(false)
  session.stop()
})

test('rejects invalid manifests, missing copies, bad pointers, ahead copies and denied locks', async () => {
  // Denied lock.
  setLockDenied()
  const { cloud } = makeCloud()
  controls.connectCloud.mockResolvedValue(cloud)
  await expect(openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal))
    .rejects.toThrow('already open in another tab')
  expect(cloud.read).not.toHaveBeenCalled()
  allowLock()

  // Pre-aborted signal.
  const aborted = new AbortController()
  aborted.abort()
  await expect(openAccount(wallet, { ask: async () => false }, () => {}, aborted.signal))
    .rejects.toMatchObject({ name: 'AbortError' })

  // Invalid manifest response.
  beforeEachSetup()
  controls.manifest = { revision: 1 }
  const invalid = makeCloud({ revision: 2, envelope: 'x' })
  controls.connectCloud.mockResolvedValue(invalid.cloud)
  await expect(openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal))
    .rejects.toThrow('Incomplete account copy')

  // Missing envelope on a non-zero revision.
  controls.connectCloud.mockResolvedValue(makeCloud({ revision: 2, envelope: null }).cloud)
  await expect(openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal))
    .rejects.toThrow('Missing account copy')

  // Malformed local pointer.
  localStorage.setItem('stemproof-account-' + owner, JSON.stringify({ scope: 'bad', revision: 0, original: 'x' }))
  controls.connectCloud.mockResolvedValue(makeCloud({ revision: 0, envelope: null }).cloud)
  await expect(openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal))
    .rejects.toThrow('Account revision unavailable')

  // Ahead copy without resolve requires recovery.
  beforeEachSetup()
  localStorage.setItem('stemproof-account-' + owner, JSON.stringify({ scope: ':' + crypto.randomUUID(), revision: 9, original: 'x' }))
  controls.connectCloud.mockResolvedValue(makeCloud({ revision: 0, envelope: null }).cloud)
  await expect(openAccount(wallet, { ask: async () => false }, () => {}, new AbortController().signal))
    .rejects.toThrow('Account revision unavailable')

  // Abort after a guest offer discards the staged cache.
  beforeEachSetup()
  const controller = new AbortController()
  controls.offerGuest.mockImplementation(async () => {
    controller.abort()
    return true
  })
  const abortCloud = makeCloud({ revision: 0, envelope: null })
  controls.connectCloud.mockResolvedValue(abortCloud.cloud)
  await expect(openAccount(wallet, { ask: async () => true }, () => {}, controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(localStorage.getItem('stemproof-import-' + owner)).toBeNull()

  expect(message(new Error('x'))).toBe('x')
  expect(message('x')).toBe('Could not sync. Try again.')
})

function beforeEachSetup() {
  allowLock()
  localStorage.clear()
  controls.connectCloud.mockReset()
  controls.decryptBackup.mockReset()
  controls.encryptBackup.mockReset()
  controls.offerGuest.mockReset()
  controls.offerGuest.mockResolvedValue(false)
  controls.decryptBackup.mockImplementation(async () => controls.manifest)
  controls.encryptBackup.mockImplementation(async (_account: string, _password: string, payload: unknown) =>
    new Blob([JSON.stringify(payload)], { type: 'application/json' }),
  )
}
