// Refresh only after reviewing all input changes. Exclude private journals.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
const file='fixtures/index.json'
const {files}=JSON.parse(readFileSync(file,'utf8'))
const hash=path=>createHash('sha256').update(readFileSync('fixtures/'+path)).digest('hex')
for(const source of files){
  if(hash(source.path)!==source.sha256)throw Error('Changed source '+source.path)
}
const paths=['masters/a.stpf','masters/stripped.wav','vectors/signing.json','trust/policy.json','trust/deployment.json','trust/validators.toml','trust/testnet.toml',
 'receipts/upstream/public.toml','receipts/upstream/bundle-65802222.json',
 'tampered/sample.wav','tampered/receipt.wav','tampered/index.json']
for(const name of ['a','b']){
  paths.push('briefs/'+name+'.json','masters/'+name+'.wav')
  for(const file of ['order.json','capture.json','proof.json'])paths.push('receipts/'+name+'/'+file)
}
const verify = name => {
  const result = execFileSync('dist/stemproof.exe', [
    'verify', 'fixtures/masters/' + name + '.wav', '--brief', 'fixtures/briefs/a.json',
    '--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml', '--json',
  ])
  const report = JSON.parse(result)
  assert.equal(report.overall, 'pass')
  return report
}
const parent = verify('a')
const child = verify('recut')
for (const field of ['txHash', 'ledger', 'purchasedAt', 'orderDigest']) {
  assert.equal(child.context[field], parent.context[field])
}
assert.notEqual(child.context.editionDigest, parent.context.editionDigest)
assert.notEqual(child.context.masterDigest, parent.context.masterDigest)
const path = 'masters/recut.wav'
const wav = readFileSync('fixtures/' + path)
// The fixture writer emits canonical 16-byte fmt followed by stereo PCM16 data.
assert.equal(wav.toString('ascii', 36, 40), 'data')
const frames = wav.readUInt32LE(40) / 4
const rate = wav.readUInt32LE(24)
assert.equal(frames, 288000)
assert.equal(rate, 48000)
const pcm = wav.subarray(44, 44 + frames * 4)
assert(pcm.equals(readFileSync('fixtures/masters/a.wav').subarray(44, 44 + pcm.length)))
const artifacts = paths.map(path => ({ path, sha256: hash(path) }))
artifacts.push({
  path, sha256: hash(path), parentEdition: parent.context.editionDigest,
  startFrame: 0, frames, rate, seconds: frames / rate,
  pcmSha256: createHash('sha256').update(pcm).digest('hex'),
  cli: { exitCode: 0, overall: child.overall, ...child.context,
    findings: child.findings.map(({ check, target, status, reason }) => ({ check, target, status, reason })) },
})
writeFileSync(file, JSON.stringify({ files, artifacts }, null, 2) + '\n')
