import { authenticate } from '../../packages/ui/src/managedTrust.ts'

// Verify a managed packet against an independently supplied issuer and campaign.
// The Rust verifier separately checks payment and WAV evidence using the signed policy.
try {
  const [issuer, publicKey, space, project, mode] = process.argv.slice(2)
  if (!issuer || !publicKey || !space || !project || !['current', 'historical'].includes(mode)) throw Error()
  const input = []
  let size = 0
  for await (const part of process.stdin) {
    size += part.length
    if (size > 512 * 1024) throw Error()
    input.push(part)
  }
  const packet = JSON.parse(Buffer.concat(input).toString('utf8'))
  const { from, until } = await authenticate(
    packet,
    [{ issuer, publicKey }],
    { space, project },
    mode === 'historical',
  )
  console.log(JSON.stringify({ issuer, space, project, mode, from, until }))
} catch {
  console.error('Cannot authenticate packet. Check issuer, campaign, dates and signed bytes.')
  process.exitCode = 1
}
