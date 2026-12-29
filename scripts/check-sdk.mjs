import { exampleSource } from './example-source.ts'
import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { randomBytes, randomUUID, createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEPLOYMENTS } from '../packages/stellar/src/deployment.ts'

const cwd = mkdtempSync(resolve(tmpdir(),'stemproof-consumer-'))
let browser
try {
  writeFileSync(cwd + '/package.json', '{"private":true,"type":"module"}')
  copyFileSync('dist/integrations/verify.tgz', cwd + '/verify.tgz')
  execSync('npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz', { cwd })
  for (const name of ['intake.mjs','browser.ts','receiver.mjs'])
    copyFileSync(cwd + '/node_modules/@stemproof/verify/examples/' + name, cwd + '/' + name)
  const typecheck = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig',
    '--strict', '--noEmit', '--module', 'nodenext', '--target', 'es2023',
    resolve(cwd,'browser.ts')], { stdio: 'inherit' })
  assert.equal(typecheck.status, 0)
  const { receive } = await import(pathToFileURL(cwd + '/receiver.mjs'))
  const secret = randomBytes(32)
  const time = String(Math.floor(Date.now()/1000))
  const body = Buffer.from(JSON.stringify({schema:'stemproof/event/1',id:randomUUID()}))
  const headers = new Headers({'stemproof-timestamp':time,
    'stemproof-signature':'v1=' + createHmac('sha256',secret).update(time+'.').update(body).digest('hex')})
  const db = new DatabaseSync(':memory:')
  try {
    assert.throws(() => receive(db,Buffer.concat([body,Buffer.from(' ')]),headers,secret), /signature/)
    db.exec('PRAGMA query_only=ON')
    assert.throws(() => receive(db,body,headers,secret), /readonly/)
    db.exec('PRAGMA query_only=OFF')
    assert.equal(receive(db,body,headers,secret),true)
    assert.equal(receive(db,body,headers,secret),false)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM inbox').get().n,1)
  } finally { db.close() }

  await build({root:cwd,configFile:false,envDir:false,logLevel:'error',build:{
    lib:{entry:resolve(cwd,'browser.ts'),formats:['iife'],name:'Adapter',fileName:()=> 'adapter.js'},
  }})
  browser = await chromium.launch()
  const page = await browser.newPage({offline:true,serviceWorkers:'block'})
  const requests = []
  page.on('request', r => requests.push(r.url()))
  await page.setContent('<input type=file multiple>')
  await page.addScriptTag({path:resolve(cwd,'dist/adapter.js')})
  for (const [vector, reasons, code] of [
    ['grant', ['PQ_MATCH'], 0],
    ['treasury', ['ASSET_MATCH', 'MUXED_PAYEE_MATCH'], 0],
    ['delegate', ['DELEGATION_VALID'], 0],
    ['sealed', ['VIEW_KEY_MISSING'], 2],
    ['opened', ['CONFIDENTIAL_MATCH'], 0],
    ['wrong-key', ['CONFIDENTIAL_MISMATCH'], 1],
    ['compliance', ['ZK_PROOF_MATCH'], 0],
    ['wrong-brief', ['ZK_INPUT_MISMATCH'], 1],
  ]) {
    const cli = spawnSync(process.execPath, ['intake.mjs', '--vector', vector], { cwd, encoding: 'utf8' })
    assert.equal(cli.status, code, cli.stderr)
    const web = await page.evaluate(name => window.Adapter.inspectVector(name), vector)
    assert.deepEqual(web, JSON.parse(cli.stdout))
    assert.deepEqual(web.reasons, reasons)
    assert.equal(web.overall, ['pass', 'fail', 'unknown'][code])
    assert.deepEqual(Object.keys(web).sort(), ['overall', 'reasons'])
  }
  assert.equal(spawnSync(process.execPath, ['intake.mjs', '--vector', 'invalid'], { cwd }).status, 3)
  const { verify, verifyCompliance, verifyConfidential, limits, withinLimit } = await import(pathToFileURL(cwd + '/node_modules/@stemproof/verify/index.js'))
  const trust = file => ({ policy: readFileSync('fixtures/' + file), validators: readFileSync('fixtures/trust/validators.toml') })
  const complianceTrust = trust('trust/v4-policy.json')
  const sealedTrust = trust('confidential/zk-policy.json')
  const legacyTrust = trust('confidential/policy.json')
  const compliance = readFileSync('fixtures/orbit/compliance/winter.stpf')
  const commitment = readFileSync('fixtures/orbit/compliance/winter.txt','utf8').trim()
  assert.equal(verifyCompliance(compliance,commitment.toUpperCase(),complianceTrust).reason,'ZK_PROOF_MATCH')
  const studio = readFileSync('fixtures/orbit/compliance/spring.stpf')
  const independent = readFileSync('fixtures/orbit/compliance/spring.txt','utf8').trim()
  assert.equal(verifyCompliance(studio,independent,complianceTrust).reason,'ZK_PROOF_MATCH')
  assert.equal(verifyCompliance(studio,commitment,complianceTrust).reason,'ZK_INPUT_MISMATCH')
  for (const [offset,reason] of [[4,'ZK_VK_UNTRUSTED'],[100,'ZK_INPUT_MISMATCH'],[1219,'ZK_PROOF_INVALID']]) {
    const bad = Buffer.from(compliance)
    bad[offset] ^= 1
    assert.equal(verifyCompliance(bad,commitment,complianceTrust).reason,reason)
  }
  const zkReceipt = readFileSync('fixtures/confidential/zk-studio.conf')
  const zkOpening = readFileSync('fixtures/confidential/zk-studio.spview')
  const zkReport = verifyConfidential(zkReceipt, zkOpening, sealedTrust)
  assert.equal(zkReport.proofSystem,'UltraHonk-ZK')
  assert.equal(zkReport.reason,'CONFIDENTIAL_MATCH')
  assert.equal(zkReport.amount,'70000000')
  assert.equal(verifyConfidential(zkReceipt, undefined, sealedTrust).reason,'VIEW_KEY_MISSING')
  const receipt = readFileSync('fixtures/confidential/checkout.conf')
  assert.equal(verifyConfidential(receipt, undefined, legacyTrust).proofSystem,'UltraHonk-non-ZK')
  const opening = readFileSync('fixtures/confidential/rehearsal.spview')
  assert.equal(verifyConfidential(receipt, undefined, legacyTrust).reason, 'VIEW_KEY_MISSING')
  assert.equal(verifyConfidential(receipt, opening, legacyTrust).amount, '23741235')
  opening[75] ^= 1
  assert.equal(verifyConfidential(receipt, opening, legacyTrust).reason, 'CONFIDENTIAL_MISMATCH')
  for (const [kind,max] of Object.entries(limits)) {
    for (const delta of [-1,0,1]) {
      assert.equal(withinLimit(kind,max + delta),delta <= 0)
      if (kind === 'record') {
        for (const char of ['a','é']) {
          const room = max + delta - 2
          const width = Buffer.byteLength(char)
          const json = JSON.stringify(char.repeat(Math.floor(room / width)) + 'a'.repeat(room % width))
          assert.equal(withinLimit(kind,Buffer.byteLength(json)),delta <= 0)
        }
      }
    }
  }
  const read = path => readFileSync('fixtures/' + exampleSource(path))
  const files = {
    wav: read('masters/a.wav'), brief: read('briefs/a.json'),
    policy: read('trust/policy.json'), validators: read('trust/validators.toml'),
  }
  assert.throws(() => verify({ ...files, policy: '' }), TypeError)
  assert.throws(() => verify({ ...files, brief: new Uint8Array(limits.record + 1) }), RangeError)
  const changed = Buffer.from(files.wav)
  changed[45] ^= 1
  assert.equal(verify({ ...files, wav: changed }).overall, 'fail')
  assert.deepEqual(JSON.parse(readFileSync('crates/verification/src/testnet.json', 'utf8')),
    DEPLOYMENTS.map(p => [p.epoch, p.checkout, p.deploymentWasmHash, p.firstLedger]))
  const policy = JSON.parse(files.policy)
  for (const [wav, brief, backup, code, override, failure] of [
    ['a', 'a', false, 0], ['a', 'b', false, 1], ['b', 'b', false, 0], ['b','a',false,1],
    ['stripped', 'a', false, 2], ['stripped', 'a', true, 0],
    ['a', 'a', false, 1, { networkPassphrase: 'Public Global Stellar Network ; September 2015' }, 'NETWORK_MISMATCH'],
    ['a', 'a', false, 1, { checkout: policy.nativeSac }, 'ASSET_NOT_ALLOWED'],
    ['a', 'a', false, 1, { checkout: DEPLOYMENTS.find(d => d.checkout !== policy.checkout).checkout }, 'POLICY_MISMATCH'],
    ['a', 'a', false, 1, { epoch: 'unknown' }, 'POLICY_MISMATCH'],
    ['a', 'a', false, 1, { deploymentWasmHash: 'ab'.repeat(32) }, 'POLICY_MISMATCH'],
  ]) {
    const args = ['masters/' + wav + '.wav', 'briefs/' + brief + '.json', 'trust/policy.json',
      'trust/validators.toml', ...(backup ? ['masters/a.stpf'] : [])].map(f => resolve('fixtures', exampleSource(f)))
    if (override) {
      args[2] = resolve(cwd, 'policy.json')
      writeFileSync(args[2], JSON.stringify({ ...policy, ...override }))
    }
    const intake = spawnSync(process.execPath, ['intake.mjs', ...args], { cwd, encoding: 'utf8' })
    const cli = spawnSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
      ['verify', args[0], '--brief', args[1], '--policy', args[2], '--validators', args[3],
        ...(backup ? ['--backup', args[4]] : []), '--json'], { encoding: 'utf8' })
    assert.equal(intake.status, code, intake.stderr)
    assert.equal(cli.status, code, cli.stderr)
    const report = JSON.parse(cli.stdout)
    assert.deepEqual(JSON.parse(intake.stdout), report)
    await page.locator('input').setInputFiles(args)
    const web = await page.locator('input').evaluate(input => window.Adapter.inspect(...input.files))
    assert.deepEqual(web,report)
    if (failure) {
      assert(web.findings.some(f => f.status === 'fail' && f.reason === failure))
    } else if (code === 1) {
      assert(web.findings.some(f => f.reason === 'CAMPAIGN_MISMATCH'))
      assert(web.findings.some(f => f.check === 'settlement' && f.status === 'pass'))
    }
  }
  assert.deepEqual(requests,[])
  const arrangement = file => readFileSync('dist/arrangement/' + file)
  for (const overall of ['pass', 'fail', 'unknown']) {
    assert.equal(verify({
      wav: arrangement('master.wav'), backup: arrangement('master.stpf'),
      brief: arrangement('rehearsal-' + overall + '.json'),
      policy: arrangement('policy.json'), validators: arrangement('validators.toml'),
    }).overall, overall)
  }
  console.log('Packed SDK verified against native reports and arrangement evidence.')
} finally {
  await browser?.close()
  rmSync(cwd, { recursive: true, force: true })
}
