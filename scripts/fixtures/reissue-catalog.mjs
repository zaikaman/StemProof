// Reissue only the bundled project-owned Testnet catalog. Leave historical
// grants intact for offline replay. No RPC, transaction or database access.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Keypair } from '../../packages/stellar/src/index.ts'
import { CATALOG, ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
import * as wasm from '../../generated/stemproof.js'

assert.equal(CATALOG.network, 'testnet')
wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const home = join(process.env.LOCALAPPDATA, 'StemProof')
const keys = new Map()
for (const name of ['standing-0','standing-1','standing-2','standing-3','standing-4','catalog-nia','catalog-mateo','catalog-imani']) {
  const signer = Keypair.fromSecret(execFileSync(join(home, 'tools/bin/stellar.exe'),
    ['keys','show',name,'--config-dir',join(home,'standing-v2')], { encoding: 'utf8' }).trim())
  keys.set(signer.publicKey(), signer)
}
const signatures = {}
const encode = g => Buffer.from(JSON.stringify(g))
for (const file of ['arrangement-catalog.json', 'arrangement-catalog-additions.json']) {
  for (const { grant, grantSignature, agreement, audio } of JSON.parse(readFileSync('fixtures/' + file))) {
    assert.equal(grant.checkout, ARRANGEMENT.checkout)
    assert.match(audio, /^audio\/[a-z0-9-]+\.wav$/)
    assert.equal(JSON.parse(wasm.importRecording(readFileSync('fixtures/' + audio))).digest, grant.source)
    assert.equal(Buffer.from(wasm.agreementDigest(agreement)).toString('hex'), grant.agreementDigest)
    assert(wasm.verifyLicenseGrant(encode(grant), Buffer.from(grantSignature, 'hex')))
    const key = keys.get(grant.payee)
    assert(key && Buffer.from(key.rawPublicKey()).toString('hex') === grant.musician, 'Missing musician for ' + audio)
    const current = encode({ ...grant, checkout: CATALOG.checkout, asset: CATALOG.nativeSac })
    const signature = key.signMessage(Buffer.from('StemProof: publish stem\n' + Buffer.from(wasm.licenseGrantDigest(current)).toString('hex')))
    assert(wasm.verifyLicenseGrant(current, signature))
    assert(!signatures[grant.source])
    signatures[grant.source] = Buffer.from(signature).toString('hex')
  }
}
writeFileSync('fixtures/catalog-signatures.json', JSON.stringify({ epoch: CATALOG.epoch, signatures }, null, 2) + '\n')
console.log('Verified and reissued', Object.keys(signatures).length, 'grants for', CATALOG.epoch)
