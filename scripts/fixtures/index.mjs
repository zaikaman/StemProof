// Refresh only after reviewing all input changes. Exclude private journals.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {exampleSource} from '../example-source.ts'
const file='fixtures/index.json'
const {files}=JSON.parse(readFileSync(file,'utf8'))
const hash=path=>createHash('sha256').update(readFileSync('fixtures/'+path)).digest('hex')
for(const source of files){
  if(hash(source.path)!==source.sha256)throw Error('Changed source '+source.path)
}
const paths=['catalog.json','masters/a.stpf','masters/stripped.wav','vectors/signing.json','trust/policy.json','trust/deployment.json','trust/validators.toml','trust/testnet.toml',
 'receipts/upstream/public.toml','receipts/upstream/bundle-65802222.json',
 'tampered/sample.wav','tampered/receipt.wav','tampered/index.json']
for(const name of ['a','b']){
  paths.push('briefs/'+name+'.json','masters/'+name+'.wav')
  for(const file of ['order.json','capture.json','proof.json'])paths.push('receipts/'+name+'/'+file)
}
const verify = name => {
  const result = execFileSync('dist/stemproof.exe', [
    'verify', 'fixtures/masters/' + name + '.wav', '--brief', 'fixtures/briefs/' + (name === 'recut' ? 'a' : name) + '.json',
    '--policy', 'fixtures/trust/policy.json', '--validators', 'fixtures/trust/validators.toml', '--json',
  ])
  const report = JSON.parse(result)
  assert.equal(report.overall, 'pass')
  return report
}
const parent = verify('a')
const second = verify('b')
assert.equal(parent.context.masterDigest, second.context.masterDigest)
assert.notEqual(parent.context.campaignId, second.context.campaignId)
assert.notEqual(parent.context.txHash, second.context.txHash)
const read = path => JSON.parse(readFileSync('fixtures/' + path, 'utf8'))
const deployment = read('trust/deployment.json')
const transactions = readFileSync('docs/release/transactions.md', 'utf8')
const orbit = read('orbit/index.json')
for (const {path, sha256} of orbit.artifacts) assert.equal(hash(exampleSource(path)), sha256, path)
for (const {ledger, hash, fee} of orbit.transactions)
  assert(transactions.includes('| ' + ledger + ' | ' + fee + ' | [' + hash + ']'), hash)
const purchases = [parent, second].map(({ context }, i) => {
  const id = ['a', 'b'][i]
  const capture = read('receipts/' + id + '/capture.json')
  const { purchase } = read('receipts/' + id + '/order.json')
  assert.equal(capture.status, 'SUCCESS')
  assert.equal(capture.hash, context.txHash)
  assert.equal(capture.ledger, context.ledger)
  assert.equal(purchase.checkout, deployment.checkout)
  assert.equal(purchase.networkId, context.networkId)
  assert.equal(context.transfers.length, 3)
  const wav = readFileSync('fixtures/masters/' + id + '.wav')
  assert.equal(wav.readUInt32LE(40), 15 * 48000 * 4)
  assert(wav.subarray(44, 44 + wav.readUInt32LE(40)).equals(
    readFileSync('fixtures/masters/stripped.wav').subarray(44)))
  return {
    path: 'masters/' + id + '.wav', profile: deployment.profile, networkId: context.networkId,
    checkout: purchase.checkout, transactionHash: capture.hash, ledger: capture.ledger,
    feeStroops: String(capture.fee), campaignId: context.campaignId, masterDigest: context.masterDigest,
    payer: purchase.payer, transfers: context.transfers,
  }
})
const restored = JSON.parse(execFileSync('dist/stemproof.exe', [
  'verify', 'fixtures/masters/stripped.wav', '--backup', 'fixtures/masters/a.stpf',
  '--brief', 'fixtures/briefs/a.json', '--policy', 'fixtures/trust/policy.json',
  '--validators', 'fixtures/trust/validators.toml', '--json',
]))
assert.equal(restored.overall, 'pass')
assert.equal(restored.context.backupUsed, true)
assert.equal(restored.context.editionDigest, parent.context.editionDigest)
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
const index = { files, artifacts, purchases }
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), index)
else writeFileSync(file, JSON.stringify(index, null, 2) + '\n')
