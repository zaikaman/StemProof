import { readFileSync } from 'node:fs'
import { verify } from '@stemproof/verify'

const [wav, brief, policy, validators, backup] = process.argv.slice(2)
try {
  if (!wav || !brief || !policy || !validators)
    throw Error('Expected WAV BRIEF POLICY VALIDATORS [BACKUP]')
  const report = verify({
    wav: readFileSync(wav),
    brief: readFileSync(brief),
    policy: readFileSync(policy),
    validators: readFileSync(validators),
    ...(backup && { backup: readFileSync(backup) }),
  })
  console.log(JSON.stringify(report))
  process.exitCode = report.overall === 'pass' ? 0 : report.overall === 'fail' ? 1 : 2
} catch (error) {
  console.error(error.message)
  process.exitCode = 3
}
