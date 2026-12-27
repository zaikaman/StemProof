import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { limits, verify, runVector } from '@stemproof/verify'

function read(path, limit) {
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > limit) throw Error('Invalid input size')
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null)
      if (!n) throw Error('Truncated input')
      offset += n
    }
    if (fstatSync(fd).size !== stat.size) throw Error('Input changed')
    return bytes
  } finally { closeSync(fd) }
}

const [wav, brief, policy, validators, backup] = process.argv.slice(2)
function inspect() {
  if (wav === '--vector' && process.argv.length === 4) return runVector(brief)
  if (!wav || !brief || !policy || !validators)
    throw Error('Expected WAV BRIEF POLICY VALIDATORS [BACKUP]')
  return verify({
    wav: read(wav, limits.wav),
    brief: read(brief, limits.record),
    policy: read(policy, limits.record),
    validators: read(validators, limits.record),
    ...(backup && { backup: read(backup, limits.backup) }),
  })
}
try {
  const report = inspect()
  console.log(JSON.stringify(report))
  process.exitCode = report.overall === 'pass' ? 0 : report.overall === 'fail' ? 1 : 2
} catch (error) {
  console.error(error.message)
  process.exitCode = 3
}
