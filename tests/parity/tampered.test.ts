import { test, expect, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { initSync, review } from '@stemproof/generated/stemproof.js'
import { verify, type Report } from '../../sdk/index.js'

const dir = mkdtempSync(join(tmpdir(), 'stemproof-negative-'))
const read = (file: string) => readFileSync('fixtures/' + file)
const a = read('masters/a.wav')
const validators = read('trust/validators.toml')
const bytes = (v: unknown) => Buffer.from(JSON.stringify(v))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const uint = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
const offset = 44 + a.readUInt32LE(40)
function inputs() {
  let cursor = offset + 14
  const fields = Array.from({ length: 5 }, () => {
    const size = a.readUInt32LE(cursor)
    cursor += 4 + size
    return a.subarray(cursor - size, cursor)
  })
  return {
    manifest: JSON.parse(fields[0]!.toString()),
    sources: fields.slice(1, 4),
    proof: JSON.parse(fields[4]!.toString()),
    brief: JSON.parse(read('briefs/a.json').toString()),
    policy: JSON.parse(read('trust/policy.json').toString()),
    master: a.subarray(0, offset),
  }
}
type Inputs = ReturnType<typeof inputs>
function rebuild(x: Inputs) {
  const fields = [bytes(x.manifest), ...x.sources, bytes(x.proof)]
  const payload = Buffer.concat([
    a.subarray(offset + 8, offset + 14),
    ...fields.flatMap((b) => [uint(b.length), b]),
  ])
  const wav = Buffer.concat([
    x.master,
    Buffer.from('stpf'),
    uint(payload.length),
    payload,
    Buffer.alloc(payload.length % 2),
  ])
  wav.writeUInt32LE(wav.length - 8, 4)
  return wav
}
const flip = (hex: string) => (hex.startsWith('0') ? '1' : '0') + hex.slice(1)
const rows: string[] = []
const observe = ({ overall, findings }: Report) => ({
  overall, findings: findings.map(({ check, reason, status }) => ({ check, reason, status })),
})
type Observation = ReturnType<typeof observe>
const cases: object[] = []
initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
  writeFileSync('dist/adversarial.tsv', rows.join('\n') + '\n')
  writeFileSync('target/parity.json', JSON.stringify(cases))
})
function mutation(
  name: string,
  check: string,
  reason: string,
  change: (x: Inputs) => void,
  expected = 'fail',
) {
  test(
    name,
    () => {
      const x = inputs()
      change(x)
      const wav = rebuild(x)
      const brief = bytes(x.brief),
        policy = bytes(x.policy)
      function save(file: string, b: Buffer) {
        const path = join(dir, file)
        writeFileSync(path, b)
        return path
      }
      const cli = process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'
      const result = spawnSync(
        cli,
        [
          'verify',
          save('master.wav', wav),
          '--json',
          '--brief',
          save('brief.json', brief),
          '--policy',
          save('policy.json', policy),
          '--validators',
          'fixtures/trust/validators.toml',
        ],
        { encoding: 'utf8', timeout: 30000 },
      )
      const evidence = {
        name, wavSha256: sha(wav), briefSha256: sha(brief), policySha256: sha(policy), validatorsSha256: sha(validators),
        expected: { check, reason, status: expected },
        cliExit: result.status, cli: null as Observation | null,
        wasm: null as Observation | null, sdk: null as Observation | null,
        status: 'failed',
      }
      cases.push(evidence)
      const native = JSON.parse(result.stdout)
      evidence.cli = observe(native)
      const { report } = JSON.parse(review(wav, undefined, brief, policy, validators))
      evidence.wasm = observe(report)
      const sdk = verify({ wav, brief, policy, validators })
      evidence.sdk = observe(sdk)
      expect(result.status).toBe(expected === 'unknown' ? 2 : expected==='pass'?0:1)
      expect(report).toStrictEqual(native)
      expect(sdk).toStrictEqual(native)
      expect(report.overall).toBe(expected)
      expect(report.findings).toContainEqual(expect.objectContaining({ check, reason, status: expected }))
      evidence.status = 'passed'
      rows.push(
        [
          name,
          sha(wav),
          sha(brief),
          sha(policy),
          check,
          reason,
          expected,
          native.overall,
          report.overall,
        ].join('\t'),
      )
    },
    45000,
  )
}
for (const slot of [0, 1, 2]) {
  mutation('source ' + slot, 'audio', 'SOURCE_MISMATCH', (x) => {
    const pcm = Buffer.from(x.sources[slot]!)
    pcm[0] = pcm[0]! ^ 1
    x.sources[slot] = pcm
  })
  mutation('standing grant ' + slot, 'signatures', 'BAD_GRANT', (x) => {
    const i = x.manifest.purchase.items[slot]
    i.grantSignature = flip(i.grantSignature)
  })
  mutation(
    'agreement ' + slot,
    'signatures',
    'TERMS_CHANGED',
    (x) => (x.manifest.privateTerms[slot].agreement += '.'),
  )
  mutation(
    'destination ' + slot,
    'recognition',
    'PAYOUT_MISMATCH',
    (x) => (x.policy.signers[slot].payout = x.manifest.purchase.payer),
  )
  for (let bit = 0; bit < 8; bit++)
    mutation(
      'permission ' + slot + '/' + bit,
      'signatures',
      'TERMS_CHANGED',
      (x) => (x.manifest.privateTerms[slot].flags ^= 1 << bit),
    )
}
mutation('below minimum','scope','INVALID_ITEMS',x=>{x.manifest.purchase.items[0].price='1'})
mutation('exceeds grant','scope','INVALID_ITEMS',x=>{x.manifest.purchase.items[1].grantedFlags=255})
mutation('master sample', 'audio', 'PCM_MISMATCH', (x) => {
  x.master = Buffer.from(x.master)
  x.master[44] = x.master[44]! ^ 1
})
mutation(
  'editor',
  'scope',
  'WRONG_EDITOR',
  (x) => (x.manifest.edition.editor = x.policy.signers[0].publicKey),
)
mutation(
  'master digest',
  'audio',
  'MASTER_MISMATCH',
  (x) => (x.manifest.edition.masterDigest = flip(x.manifest.edition.masterDigest)),
)
mutation(
  'recipe kind',
  'signatures',
  'BAD_EDITION_SIGNATURE',
  (x) => (x.manifest.edition.recipe = '0101' + x.manifest.edition.recipe.slice(4)),
)
mutation(
  'edition signature',
  'signatures',
  'BAD_EDITION_SIGNATURE',
  (x) => (x.manifest.edition.signature = flip(x.manifest.edition.signature)),
)
mutation(
  'transaction',
  'settlement',
  'WRONG_ORDER',
  (x) => (x.manifest.edition.transactionHash = flip(x.manifest.edition.transactionHash)),
)
mutation('campaign', 'scope', 'CAMPAIGN_MISMATCH', (x) => (x.brief.campaignId = flip(x.brief.campaignId)))
mutation('recipient', 'scope', 'RECIPIENT_MISMATCH', (x) => (x.brief.recipientId = flip(x.brief.recipientId)))
mutation(
  'exclusive end',
  'scope',
  'OUT_OF_SCOPE',
  (x) => (x.brief.useAt = x.manifest.privateTerms[0].validUntil),
)
mutation(
  'validator digest',
  'settlement',
  'VALIDATOR_MISMATCH',
  (x) => (x.policy.validatorFileSha256 = flip(x.policy.validatorFileSha256)),
)
mutation('protocol', 'settlement', 'POLICY_MISMATCH', (x) => x.policy.protocol++)
mutation('wallet editor without label', 'recognition', 'WALLET_VERIFIED', (x) => x.policy.signers.pop(), 'pass')
mutation(
  'coverage',
  'settlement',
  'NO_COVERAGE',
  (x) => (x.policy.firstLedger = x.policy.lastLedger),
  'unknown',
)
mutation(
  'borrowed proof',
  'settlement',
  'WRONG_ORDER',
  (x) => (x.proof = JSON.parse(read('receipts/b/proof.json').toString())),
)
mutation('missing set', 'settlement', 'PROOF_INCOMPLETE', (x) => delete x.proof.transactions, 'unknown')
mutation('duplicate claim', 'settlement', 'INVALID_PROOF', (x) => x.proof.claims.push(x.proof.claims[0]))
mutation('return', 'settlement', 'INVALID_PROOF', (x) => (x.proof.claims[0].return_value = 'AAAAAQAAAAE='))
for (const op of ['pop', 'reverse', 'duplicate', 'alter'])
  mutation('events ' + op, 'settlement', 'INVALID_PROOF', (x) => {
    const events = x.proof.claims[0].events
    if (op === 'duplicate') events.push(events[0])
    else if (op === 'alter') events[0] = flip(events[0])
    else events[op]()
  })
