import { EventEmitter } from 'node:events'
import { test, expect, vi, beforeEach } from 'vitest'
import { checkBinary, exnode, exnodeArgs } from '../src/exnode.ts'
import { CollectionError } from '../src/backoff.ts'
import type { Profile } from '../src/config.ts'

const controls = vi.hoisted(() => ({
  spawn: vi.fn(),
  stream: vi.fn(),
  digest: process.platform === 'win32'
    ? 'd71e8bc57dafaba1b03349d65dbcf452444e27c06ab58f1ab71caade14978c10'
    : '5edf58e46f59420819d81c8ae88da04164f3fddcf8c60359182efd487c5a8186',
}))

vi.mock('node:crypto', () => ({
  createHash: () => ({
    update() {
      return this
    },
    digest: () => controls.digest,
  }),
}))

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: controls.spawn,
}))

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  createReadStream: controls.stream,
}))

const profile: Profile = {
  profile: 'testnet-p30-20261218-v2-1',
  network: 'testnet',
  rpc: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  checkout: 'CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ',
  nativeSac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  archive: 'https://history.stellar.org/prd/core-testnet/core_testnet_001',
  exnode: '/exnode',
}

class FakeStream extends EventEmitter {
  output = ''
  async *[Symbol.asyncIterator]() {
    yield Buffer.from('binary')
  }
}

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  stdin = undefined
  killed = false
  kill() {
    this.killed = true
    return true
  }
}

beforeEach(() => {
  controls.spawn.mockReset()
  controls.stream.mockReset()
  controls.stream.mockImplementation(() => new FakeStream())
})

test('arguments validate hashes and ledger bounds', () => {
  const txHash = 'a'.repeat(64)
  expect(exnodeArgs(profile, txHash)).toEqual([
    'bundle', '--network', profile.network, '--rpc', profile.rpc, '--archive', profile.archive,
    '--invocation', txHash + ':0', '--txset',
  ])
  expect(exnodeArgs(profile, txHash, 123)).toContain('123')
  for (const bad of ['', 'A'.repeat(64), 'a'.repeat(63)]) {
    expect(() => exnodeArgs(profile, bad)).toThrow(CollectionError)
  }
  for (const ledger of [0, 1.5, 0xffffffff]) {
    expect(() => exnodeArgs(profile, txHash, ledger)).toThrow(CollectionError)
  }
})

test('binary verification rejects missing paths and checksum mismatches', async () => {
  controls.stream.mockImplementationOnce(() => {
    throw Error('missing file')
  })
  await expect(checkBinary('/missing/exnode', new AbortController().signal)).rejects.toThrow()
  const good = controls.digest
  controls.digest = 'wrong'
  try {
    await expect(checkBinary('/exnode', new AbortController().signal)).rejects.toBeInstanceOf(CollectionError)
  } finally {
    controls.digest = good
  }
})

function fakeChildRun(
  chunks: Buffer[],
  options: { code?: number | null; stderr?: string; error?: boolean; oversized?: boolean } = {},
) {
  const child = new FakeChild()
  controls.spawn.mockImplementation(() => {
    queueMicrotask(() => {
      if (options.error) {
        child.emit('error', new Error('spawn failed'))
        child.emit('close', null)
        return
      }
      for (const chunk of chunks) child.stdout.emit('data', chunk)
      if (options.oversized) child.stdout.emit('data', Buffer.alloc(21 << 20))
      if (options.stderr) child.stderr.emit('data', Buffer.from(options.stderr))
      child.emit('close', options.code ?? 0)
    })
    return child
  })
}

test('spawn returns stdout, handles absence and classifies stderr failures', async () => {
  const good = controls.digest
  controls.stream.mockImplementation(() => new FakeStream())
  try {
    const txHash = 'c'.repeat(64)
    const signal = new AbortController().signal
    fakeChildRun([Buffer.from('ok')])
    await expect(exnode(profile, txHash, signal)).resolves.toBe('ok')

    fakeChildRun([], { code: 1, stderr: 'transaction not found or outside RPC retention' })
    await expect(exnode(profile, txHash, signal)).resolves.toBeNull()

    fakeChildRun([], { code: 1, stderr: 'checkpoint not published' })
    await expect(exnode(profile, txHash, signal)).rejects.toMatchObject({ reason: 'checkpoint' })

    fakeChildRun([], { code: 1, stderr: 'HTTP 429' })
    await expect(exnode(profile, txHash, signal)).rejects.toMatchObject({ reason: 'throttled' })

    fakeChildRun([], { code: 1, stderr: 'unsupported request' })
    await expect(exnode(profile, txHash, signal)).rejects.toMatchObject({ reason: 'unsupported' })

    fakeChildRun([], { code: 1, stderr: 'other' })
    await expect(exnode(profile, txHash, signal)).rejects.toMatchObject({ reason: 'unavailable' })

    fakeChildRun([], { error: true })
    await expect(exnode(profile, txHash, signal)).rejects.toMatchObject({ reason: 'unavailable' })

    fakeChildRun([], { code: 1, oversized: true })
    await expect(exnode(profile, txHash, signal)).rejects.toMatchObject({ reason: 'unsupported' })

    fakeChildRun([], { code: 0 })
    const abort = new AbortController()
    abort.abort()
    await expect(exnode(profile, txHash, abort.signal)).rejects.toThrow()
  } finally {
    controls.digest = good
  }
})

test('concurrent exnode calls are rejected while a binary check is running', async () => {
  const signal = new AbortController().signal
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const good = controls.digest
  controls.digest = 'wrong'
  controls.stream.mockImplementationOnce(() => ({
    async *[Symbol.asyncIterator]() {
      await gate
      yield Buffer.from('wrong')
    },
  }))
  try {
    const first = exnode(profile, 'a'.repeat(64), signal)
    await expect(exnode(profile, 'b'.repeat(64), signal)).rejects.toMatchObject({ reason: 'unavailable' })
    release()
    await expect(first).rejects.toBeInstanceOf(CollectionError)
  } finally {
    controls.digest = good
  }
})
