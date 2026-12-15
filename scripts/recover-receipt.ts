// Offline use after pnpm bindings. The archive must contain N and N+1 and
// a single --tx claim. This command never opens a wallet or a database.
import { closeSync, fstatSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import { initSync, strictJson, verifySettlement } from '../generated/stemproof.js'
import { reconstruct, type EvidenceRecord } from '../packages/stellar/src/reconstruct.ts'

function bounded(path: string, max: number) {
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size || stat.size > max) throw new Error('Invalid file')
    const data = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < data.length) {
      const size = readSync(fd, data, offset, data.length - offset, null)
      if (!size) throw new Error('Truncated file')
      offset += size
    }
    return data
  } finally {
    closeSync(fd)
  }
}

const [journal, txHash, archive, policyFile, validatorsFile, out] = process.argv.slice(2)
if (process.argv.length !== 8 || !journal || !txHash || !archive || !policyFile || !validatorsFile || !out) {
  console.error('Usage: node scripts/recover-receipt.ts journal.json TX_HASH archive.json policy.json validators.toml proof.json')
  process.exit(2)
}
try {
  initSync({ module: readFileSync(new URL('../generated/stemproof_bg.wasm', import.meta.url)) })
  const policy = bounded(policyFile, 128 << 10)
  const validators = bounded(validatorsFile, 128 << 10)
  const { networkPassphrase } = JSON.parse(strictJson(policy))
  const { schema, profile, purchase, privateTerms, attempts } = JSON.parse(strictJson(bounded(journal, 16 << 20)))
  if (schema !== 'stemproof/recovery/1' || !Array.isArray(attempts) || attempts.length > 32) throw new Error('Invalid journal')
  const rows = attempts.filter((row: EvidenceRecord) => row.txHash === txHash)
  if (rows.length !== 1) throw new Error('Missing or ambiguous reference')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bounded(archive, 20 << 20))
  // Extract only the evidence. No imported status or fee grants permission to pay.
  const bundle = Buffer.from(reconstruct(text, rows[0], networkPassphrase))
  const order = Buffer.from(JSON.stringify({ profile, purchase, privateTerms }))
  const settlement = verifySettlement(order, txHash, bundle, policy, validators)
  writeFileSync(out, bundle, { flag: 'wx', mode: 0o600, flush: true })
  console.log(settlement)
} catch {
  console.error('Recovery failed. Check journal metadata, archive, independent trust files and unused output path.')
  process.exitCode = 1
}
