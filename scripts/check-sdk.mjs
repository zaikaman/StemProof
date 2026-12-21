import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execSync, spawnSync } from 'node:child_process'
import { relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const cwd = mkdtempSync(resolve('dist/consumer-'))
try {
  writeFileSync(cwd + '/package.json', '{"private":true,"type":"module"}')
  for (const file of ['verify.tgz', 'browser.ts', 'intake.mjs'])
    copyFileSync('dist/integrations/' + file, cwd + '/' + file)
  execSync('npm install --offline --ignore-scripts --no-audit --no-fund ./verify.tgz', { cwd })
  const typecheck = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig',
    '--strict', '--noEmit', '--module', 'nodenext', '--target', 'es2023',
    relative(process.cwd(), cwd + '/browser.ts')], { stdio: 'inherit' })
  assert.equal(typecheck.status, 0)
  const { verify } = await import(pathToFileURL(cwd + '/node_modules/@stemproof/verify/index.js'))
  const read = path => readFileSync('fixtures/' + path)
  const files = {
    wav: read('masters/a.wav'), brief: read('briefs/a.json'),
    policy: read('trust/policy.json'), validators: read('trust/validators.toml'),
  }
  assert.throws(() => verify({ ...files, policy: '' }), TypeError)
  assert.throws(() => verify({ ...files, brief: new Uint8Array(131073) }), RangeError)
  const changed = Buffer.from(files.wav)
  changed[45] ^= 1
  assert.equal(verify({ ...files, wav: changed }).overall, 'fail')
  for (const [wav, brief, backup, code] of [
    ['a', 'a', false, 0], ['a', 'b', false, 1], ['b', 'b', false, 0],
    ['stripped', 'a', false, 2], ['stripped', 'a', true, 0],
  ]) {
    const args = ['masters/' + wav + '.wav', 'briefs/' + brief + '.json', 'trust/policy.json',
      'trust/validators.toml', ...(backup ? ['masters/a.stpf'] : [])].map(f => resolve('fixtures', f))
    const intake = spawnSync(process.execPath, ['intake.mjs', ...args], { cwd, encoding: 'utf8' })
    const cli = spawnSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
      ['verify', args[0], '--brief', args[1], '--policy', args[2], '--validators', args[3],
        ...(backup ? ['--backup', args[4]] : []), '--json'], { encoding: 'utf8' })
    assert.equal(intake.status, code, intake.stderr)
    assert.equal(cli.status, code, cli.stderr)
    assert.deepEqual(JSON.parse(intake.stdout), JSON.parse(cli.stdout))
  }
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
  rmSync(cwd, { recursive: true, force: true })
}
