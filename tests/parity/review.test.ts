import {createHash} from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import * as core from '@stemproof/generated/stemproof.js'

const temp = mkdtempSync(join(tmpdir(), 'stemproof-parity-'))
const read = (path: string) => readFileSync('fixtures/' + path)
const a = read('masters/a.wav')
const b = read('masters/b.wav')
const clean = read('audio/mix.wav')
const briefA = read('briefs/a.json')
const briefB = read('briefs/b.json')
const policy = read('trust/policy.json')
const validators = read('trust/validators.toml')
const offset = 44 + a.readUInt32LE(40)
const backup = a.subarray(offset + 8, offset + 8 + a.readUInt32LE(offset + 4))
const unsupported = Buffer.from(a)
const schema = 'stemproof/manifest/2'
const index = unsupported.indexOf(schema, offset)
if (index < 0) throw new Error('fixture schema missing')
unsupported[index + schema.length - 1] = 0x33
const changedPolicy = JSON.parse(policy.toString())
changedPolicy.signers.shift()
const altered = Buffer.from(a)
const agreement = altered.indexOf('"agreement":"', offset)
if (agreement < 0) throw new Error('fixture agreement missing')
altered[agreement + '"agreement":"'.length] = 0x5a

beforeAll(() => {
  core.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})
afterAll(() => rmSync(temp, { recursive: true, force: true }))

interface Scenario {
  name: string
  wav: Buffer
  brief?: Buffer
  trust?: Buffer
  sidecar?: Buffer
  status: 'pass' | 'fail' | 'unknown'
  reason?: string
}

const cases: Scenario[] = [
  { name: 'required hybrid evidence absent', wav: a, trust: Buffer.from(JSON.stringify({
    ...JSON.parse(policy.toString()), pqPolicy: 'required_hybrid',
  })), status: 'fail', reason: 'PQ_KEY_MISSING' },
  { name: 'truncated PQ table', wav: clean, sidecar: Buffer.concat([backup, Buffer.from('PQKG')]),
    status: 'fail', reason: 'PQ_MISMATCH' },
  { name: 'A', wav: a, status: 'pass' },
  { name: 'Six-second recut', wav: read('masters/recut.wav'), status: 'pass' },
  { name: 'B', wav: b, brief: briefB, status: 'pass' },
  { name: 'A against B', wav: a, brief: briefB, status: 'fail', reason: 'CAMPAIGN_MISMATCH' },
  { name: 'B against A', wav: b, status: 'fail', reason: 'CAMPAIGN_MISMATCH' },
  { name: 'altered sample', wav: read('tampered/sample.wav'), status: 'fail', reason: 'PCM_MISMATCH' },
  { name: 'borrowed receipt', wav: read('tampered/receipt.wav'), status: 'fail', reason: 'WRONG_ORDER' },
  { name: 'altered terms', wav: altered, status: 'fail', reason: 'TERMS_CHANGED' },
  { name: 'missing brief', wav: a, brief: Buffer.alloc(0), status: 'unknown', reason: 'NO_BRIEF' },
  { name: 'wallet without display hint', wav: a, trust: Buffer.from(JSON.stringify(changedPolicy)), status: 'pass', reason: 'WALLET_VERIFIED' },
  { name: 'no policy', wav: a, trust: Buffer.alloc(0), status: 'unknown', reason: 'NO_POLICY' },
  { name: 'future schema', wav: unsupported, status: 'unknown', reason: 'UNSUPPORTED_VERSION' },
  { name: 'stripped', wav: clean, status: 'unknown', reason: 'EVIDENCE_MISSING' },
  { name: 'restored', wav: clean, sidecar: backup, status: 'pass' },
  { name: 'empty backup', wav: a, sidecar: Buffer.alloc(0), status: 'fail', reason: 'BACKUP_CONFLICT' },
  { name: 'conflicting backup', wav: b, sidecar: backup, status: 'fail' },
]

test.each(cases)('$name — complete native / browser report parity', ({ wav, sidecar, brief = briefA, trust = policy, status, reason }) => {
  function save(file: string, bytes: Buffer) {
    const path = join(temp, file)
    writeFileSync(path, bytes)
    return path
  }
  const args = ['verify', save('master.wav', wav), '--json']
  if (sidecar) args.push('--backup', save('backup.stpf', sidecar))
  if (brief.length) args.push('--brief', save('brief.json', brief))
  if (trust.length) args.push('--policy', save('policy.json', trust), '--validators', save('validators.toml', validators))
  const cli = process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'
  const result = spawnSync(cli, args, { encoding: 'utf8', timeout: 30_000 })
  if (result.error) throw result.error
  const native = JSON.parse(result.stdout)
  const { report } = JSON.parse(core.review(wav, sidecar, brief, trust, trust.length ? validators : new Uint8Array()))
  // No filtering, sorting or truncating. JSON decoding removes whitespace and
  // object-key order only. Every context field and array position must match.
  expect(report).toStrictEqual(native)
  expect(result.status, result.stderr).toBe({ pass: 0, fail: 1, unknown: 2 }[status])
  expect(report.schema).toBe('stemproof/review/1')
  expect(report.overall).toBe(status)
  if (reason) {
    const finding = report.findings.find((f: { reason: string }) => f.reason === reason)
    expect(finding).toBeDefined()
    if (reason === 'PCM_MISMATCH') {
      expect(finding.actual).toMatchObject({ frame: 1, channel: 0 })
    }
  }
}, 45_000)

test('checked imports and signed fields use the same raw digests as verification', () => {
  const manifest = backup.subarray(10, 10 + backup.readUInt32LE(6))
  const { edition, purchase, privateTerms } = JSON.parse(manifest.toString())
  const { report } = JSON.parse(core.review(a, undefined, briefA, policy, validators))
  const order = core.orderDigest(Buffer.from(JSON.stringify(purchase)))
  expect(Buffer.from(order).toString('hex')).toBe(report.context.orderDigest)
  const signedEdition = core.editionDigest(manifest)
  expect(Buffer.from(signedEdition).toString('hex')).toBe(report.context.editionDigest)
  expect(core.verifySignature(Buffer.from(edition.editor, 'hex'), createHash('sha256').update('Stellar Signed Message:\nStemProof: sign edition\n'+Buffer.from(signedEdition).toString('hex')).digest(), Buffer.from(edition.signature, 'hex'))).toBe(true)
  const frames: number[] = []
  for (const [slot, name] of ['drums', 'bass', 'keys'].entries()) {
    const item = purchase.items[slot]
    const mono = JSON.parse(core.importMono(read('audio/' + name + '.wav')))
    expect(mono).toEqual({ frames: 720_000, offset: 44, digest: item.source })
    frames.push(mono.frames)
    const commitment = core.termsDigest(Buffer.from(JSON.stringify(privateTerms[slot])))
    expect(Buffer.from(commitment).toString('hex')).toBe(item.terms)
    const {grantSignature,terms: _terms,price: _price,grantedFlags: _grantedFlags,...fields}=item
    const {networkId,checkout,nativeSac}=purchase
    const grant={networkId,checkout,nativeSac,...fields}
    const signature=Buffer.from(grantSignature,'hex')
    expect(core.verifyStandingGrant(Buffer.from(JSON.stringify(grant)),signature)).toBe(true)
    expect(core.verifyStandingGrant(Buffer.from(JSON.stringify({...grant,slot:(slot+1)%3})),signature)).toBe(false)
  }
  const flags = JSON.parse(core.permissions(manifest, new Uint32Array(frames), 'private'))
  expect(flags).toHaveLength(3)
  expect(flags.some((f: { status: string }) => f.status !== 'pass')).toBe(false)
  const denied = JSON.parse(manifest.toString())
  denied.privateTerms[0].flags &= ~2
  const updated = Buffer.from(JSON.stringify(denied))
  const findings = JSON.parse(core.permissions(updated, new Uint32Array(frames), 'private'))
  expect(findings).toContainEqual(expect.objectContaining({ target: 'slot:0', status: 'fail', reason: 'PERMISSION_DENIED' }))

  function errorCode(call: () => unknown) {
    try {
      call()
    } catch (error) {
      if (!(error instanceof core.BindingError)) throw error
      const code = error.code
      error.free()
      return code
    }
    throw new Error('expected a typed failure')
  }
  expect(errorCode(() => core.importMono(clean))).toBe('BAD_FORMAT')
  expect(errorCode(() => core.permissions(manifest, new Uint32Array(1), 'private'))).toBe('INVALID_FRAMES')
})
