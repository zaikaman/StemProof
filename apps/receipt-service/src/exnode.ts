import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { spawn } from 'node:child_process'
import { CollectionError } from './backoff.ts'
import { assertCollector, providers, type Profile } from './config.ts'

export function exnodeArgs(profile: Profile, txHash: string, ledger?: number) {
  assertCollector(profile)
  if (!/^[a-f0-9]{64}$/.test(txHash) || (ledger !== undefined &&
    (!Number.isInteger(ledger) || ledger < 1 || ledger >= 0xffffffff))) throw new CollectionError('unsupported')
  const claim = ledger === undefined ? ['--invocation', txHash + ':0'] : ['--ledger', String(ledger), '--tx', txHash]
  return ['bundle', '--network', providers[profile.network].exnodeNetwork, '--rpc', profile.rpc, '--archive', profile.archive, ...claim, '--txset']
}

// Windows toolchain pin and the Linux amd64 build in the service Dockerfile.
export async function checkBinary(path: string, signal: AbortSignal) {
  const expected = process.platform === 'win32'
    ? 'd71e8bc57dafaba1b03349d65dbcf452444e27c06ab58f1ab71caade14978c10'
    : '5edf58e46f59420819d81c8ae88da04164f3fddcf8c60359182efd487c5a8186'
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) digest.update(chunk)
  if (digest.digest('hex') !== expected) throw new CollectionError('unavailable')
}

let running = false

/** stdout is staged only in bounded memory. No partial output file can survive a crash. */
export async function exnode(profile: Profile, txHash: string, signal: AbortSignal, ledger?: number): Promise<string | null> {
  if (running) throw new CollectionError('unavailable')
  running = true
  try {
    const args = exnodeArgs(profile, txHash, ledger)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
    await checkBinary(profile.exnode, deadline)
    deadline.throwIfAborted()
    return await new Promise<string | null>((resolve, reject) => {
      const child = spawn(profile.exnode, args, {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false,
        env: { SystemRoot: process.env.SystemRoot, GOMEMLIMIT: '256MiB' },
      })
      let failed = false
      const stop = () => {
        failed = true
        child.kill('SIGKILL')
      }
      deadline.addEventListener('abort', stop, { once: true })
      child.once('error', () => { failed = true })
      const stdout: Buffer[] = []
      let size = 0
      let stderr = ''
      child.stdout.on('data', (part: Buffer) => {
        size += part.length
        if (size > 20 << 20) stop()
        else stdout.push(part)
      })
      child.stderr.on('data', (part: Buffer) => {
        if (Buffer.byteLength(stderr) + part.length > 16 << 10) stop()
        else stderr += part.toString()
      })
      child.once('close', code => {
        deadline.removeEventListener('abort', stop)
        if (size > 20 << 20) return reject(new CollectionError('unsupported'))
        if (failed || deadline.aborted) return reject(new CollectionError('unavailable'))
        if (code === 0) return resolve(Buffer.concat(stdout, size).toString('utf8'))
        if (ledger === undefined && stderr.includes('transaction not found or outside RPC retention')) return resolve(null)
        if (/checkpoint.*not published/i.test(stderr)) return reject(new CollectionError('checkpoint'))
        if (/\b429\b/.test(stderr)) return reject(new CollectionError('throttled'))
        if (/unsupported|bad request/i.test(stderr)) return reject(new CollectionError('unsupported'))
        reject(new CollectionError('unavailable'))
      })
    })
  } finally {
    running = false
  }
}
