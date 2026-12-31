import { exampleSource } from './example-source.ts'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { hash, randomBytes, randomUUID, createHmac } from 'node:crypto'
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
  const sums = readFileSync('dist/integrations/SHA256SUMS', 'utf8').trim().split(/\r?\n/)
  const expectedFiles = ['verify.tgz', 'intake.mjs', 'cli.mjs']
  assert.equal(sums.length, expectedFiles.length)
  for (const [index, name] of expectedFiles.entries()) {
    const digest = hash('sha256', readFileSync('dist/integrations/' + name))
    assert.equal(sums[index], `${digest}  ${name}`)
  }
  execSync('npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz', { cwd })
  const pkg = JSON.parse(readFileSync(cwd + '/node_modules/@stemproof/verify/package.json', 'utf8'))
  assert.deepEqual(pkg.bin, { 'stemproof-verify': './cli.mjs' })
  assert.equal(pkg.engines?.node, '>=22')
  const cliSource = readFileSync('sdk/cli.mjs', 'utf8')
  const packedCli = readFileSync(cwd + '/node_modules/@stemproof/verify/cli.mjs', 'utf8')
  assert.equal(packedCli, cliSource)
  assert.doesNotMatch(cliSource, /\bfetch\s*\(|XMLHttpRequest|WebSocket|\bnode:(?:http|http2|https|net|tls|dns|dgram)\b|\bundici\b/)
  const noNetHook = 'data:text/javascript,' + encodeURIComponent(
    "import http from 'node:http'; import https from 'node:https'; import net from 'node:net'; import dns from 'node:dns';" +
    "const deny = () => { throw Error('Unexpected network call') };" +
    "globalThis.fetch = deny; http.request = deny; http.get = deny; https.request = deny; https.get = deny; net.connect = deny; dns.lookup = deny;",
  )
  const binEnv = {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + noNetHook].filter(Boolean).join(' '),
  }
  const packedCliPath = resolve(cwd, 'node_modules/@stemproof/verify/cli.mjs')
  const binPath = resolve(cwd, 'node_modules/.bin', process.platform === 'win32' ? 'stemproof-verify.ps1' : 'stemproof-verify')
  assert.equal(existsSync(binPath), true, 'Missing installed stemproof-verify binary')
  const runShim = (args) => process.platform === 'win32'
    ? spawnSync('pwsh', ['-NoProfile', '-File', binPath, ...args], { cwd, encoding: 'utf8', env: binEnv })
    : spawnSync(binPath, args, { cwd, encoding: 'utf8', env: binEnv })
  const runBin = (args) => process.platform === 'win32'
    ? spawnSync(process.execPath, [packedCliPath, ...args], { cwd, encoding: 'utf8', env: binEnv })
    : spawnSync(binPath, args, { cwd, encoding: 'utf8', env: binEnv })
  const help = runShim(['--help'])
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /Usage:/)
  assert.match(help.stdout, /Exit codes:/)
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
    const bin = vector === 'grant' ? runShim(['--vector', vector]) : runBin(['--vector', vector])
    assert.equal(bin.status, code, bin.stderr)
    const web = await page.evaluate(name => window.Adapter.inspectVector(name), vector)
    assert.deepEqual(web, JSON.parse(cli.stdout))
    assert.deepEqual(JSON.parse(bin.stdout), web)
    assert.deepEqual(web.reasons, reasons)
    assert.equal(web.overall, ['pass', 'fail', 'unknown'][code])
    assert.deepEqual(Object.keys(web).sort(), ['overall', 'reasons'])
  }
  assert.equal(spawnSync(process.execPath, ['intake.mjs', '--vector', 'invalid'], { cwd }).status, 3)
  const badVector = runBin(['--vector', 'invalid'])
  assert.equal(badVector.status, 3)
  assert.ok(badVector.stderr.trim().length > 0)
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
    const binFlags = [args[0], '--brief', args[1], '--policy', args[2], '--validators', args[3],
      ...(backup ? ['--backup', args[4]] : []), '--json']
    const bin = (wav === 'a' && brief === 'a' && !override) ? runShim(binFlags) : runBin(binFlags)
    const cli = spawnSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
      ['verify', args[0], '--brief', args[1], '--policy', args[2], '--validators', args[3],
        ...(backup ? ['--backup', args[4]] : []), '--json'], { encoding: 'utf8' })
    assert.equal(intake.status, code, intake.stderr)
    assert.equal(bin.status, code, bin.stderr)
    assert.equal(cli.status, code, cli.stderr)
    const report = JSON.parse(cli.stdout)
    assert.deepEqual(JSON.parse(intake.stdout), report)
    assert.deepEqual(JSON.parse(bin.stdout), report)
    if (!override) {
      const binPos = runBin(args)
      assert.equal(binPos.status, code, binPos.stderr)
      assert.deepEqual(JSON.parse(binPos.stdout), report)
    }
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
  const extractStpf = (wavPath, outPath) => {
    const wav = readFileSync(wavPath)
    let off = 12
    while (off + 8 <= wav.length) {
      const id = wav.toString('ascii', off, off + 4)
      const sz = wav.readUInt32LE(off + 4)
      if (id === 'stpf') {
        writeFileSync(outPath, wav.subarray(off + 8, off + 8 + sz))
        return
      }
      off += 8 + sz + (sz & 1)
    }
    throw Error(`Missing stpf chunk in ${wavPath}`)
  }
  const uniqueDir = resolve(cwd, 'vault-unique')
  const ambigDir = resolve(cwd, 'vault-ambig')
  mkdirSync(uniqueDir, { recursive: true })
  mkdirSync(ambigDir, { recursive: true })
  copyFileSync(resolve('fixtures/orbit/masters/a.stpf'), resolve(uniqueDir, 'spring.stpf'))
  copyFileSync(resolve('fixtures/orbit/masters/a.stpf'), resolve(uniqueDir, 'spring-copy.stpf'))
  copyFileSync(resolve('fixtures/orbit/masters/a.stpf'), resolve(ambigDir, 'spring.stpf'))
  extractStpf(resolve('fixtures/orbit/masters/b.wav'), resolve(ambigDir, 'winter.stpf'))
  const strippedArgs = [
    resolve('fixtures/orbit/masters/stripped.wav'),
    '--brief', resolve('fixtures/orbit/briefs/a.json'),
    '--policy', resolve('fixtures/orbit/trust/policy.json'),
    '--validators', resolve('fixtures/trust/validators.toml'),
  ]
  const nativeBin = resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof')
  for (const [dir, expectedCode, expectedReason] of [
    [uniqueDir, 0, 'PACKAGE_VALID'],
    [ambigDir, 2, 'MULTIPLE_BACKUPS_MATCH'],
  ]) {
    const sdkVault = runBin([...strippedArgs, '--evidence-dir', dir, '--json'])
    const nativeVault = spawnSync(nativeBin, ['verify', ...strippedArgs, '--evidence-dir', dir, '--json'], { encoding: 'utf8' })
    assert.equal(sdkVault.status, expectedCode, sdkVault.stderr)
    assert.equal(nativeVault.status, expectedCode, nativeVault.stderr)
    const sdkReport = JSON.parse(sdkVault.stdout)
    const nativeReport = JSON.parse(nativeVault.stdout)
    assert.deepEqual(sdkReport, nativeReport)
    assert.ok(sdkReport.findings.some((f) => f.reason === expectedReason))
  }
  const sample = ['masters/a.wav', 'briefs/a.json', 'trust/policy.json', 'trust/validators.toml']
    .map(f => resolve('fixtures', exampleSource(f)))
  for (const badArgs of [
    [],
    [sample[0]],
    [sample[0], '--brief', sample[1], '--policy', sample[2]],
    [sample[0], '--brief'],
    [sample[0], '--brief', '--policy', sample[2], '--validators', sample[3]],
    [sample[0], '--brief', sample[1], '--policy', sample[2], '--validators', sample[3], '--unknown'],
    [sample[0], '-x'],
    [sample[0], '--brief', sample[1], '--brief', sample[1], '--policy', sample[2], '--validators', sample[3]],
    [sample[0], '--brief', sample[1], '--policy', sample[2], '--validators', sample[3], '--json', '--json'],
    [sample[0], sample[1], '--policy', sample[2], '--validators', sample[3]],
    [...sample, '--brief', sample[1]],
    ['--vector'],
    ['--vector', 'grant', '--vector', 'treasury'],
    ['--vector', 'grant', '--brief', sample[1]],
    ['--vector', 'grant', sample[0]],
    ['--help', '--json'],
    [resolve(cwd, 'missing.wav'), sample[1], sample[2], sample[3]],
    [cwd, sample[1], sample[2], sample[3]],
  ]) {
    const bad = badArgs.length === 0 ? runShim(badArgs) : runBin(badArgs)
    assert.equal(bad.status, 3, `Expected exit 3 for ${JSON.stringify(badArgs)}, got ${bad.status}: ${bad.stdout}`)
    assert.ok(bad.stderr.trim().length > 0, `Expected stderr for ${JSON.stringify(badArgs)}`)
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
