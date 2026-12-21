// Local SDK test vector. Only public order fields cross into the Soroban test host.
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Keypair } from '../../packages/stellar/src/index.ts'
import { privateLicense } from '../../packages/stellar/src/permission.ts'
import { initSync, licenseOrderDigest, licenseTermsDigest } from '../../generated/stemproof.js'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const { purchase } = JSON.parse(readFileSync('fixtures/vectors/signing.json', 'utf8'))[0].manifest
const { networkId, checkout, nativeSac, payer } = purchase
const artist = Keypair.random()
const hex = value => Buffer.from(value).toString('hex')
const encode = value => Buffer.from(JSON.stringify(value))
const grant = {
  networkId, checkout, nativeSac, source: purchase.items[0].source,
  payee: artist.publicKey(), musician: hex(artist.rawPublicKey()),
}
const proposal = {
  agreement: 'One campaign with shorter editions and private source handoff.',
  price: '60000000', flags: 127, validFrom: '1', validUntil: '86401',
}
const scope = {
  campaignId: hex(randomBytes(32)), recipientId: hex(randomBytes(32)),
  label: 'Northstar / Summer', salt: hex(randomBytes(32)),
}
const { digest, terms, grant: signed } = privateLicense(grant, scope, payer, proposal)
const grantSignature = hex(artist.signMessage(Buffer.from('StemProof: sign permission\n' + digest)))
const item = {
  ...purchase.items[0], musician: signed.musician, payee: signed.payee, grantSignature,
  agreementDigest: signed.agreementDigest, terms: hex(licenseTermsDigest(encode(terms))),
  validFrom: signed.validFrom, validUntil: signed.validUntil, price: signed.minPrice, minPrice: signed.minPrice,
  grantedFlags: terms.flags, allowedFlags: signed.allowedFlags,
}
const orderDigest = hex(licenseOrderDigest(encode({ ...purchase, items: [item] })))
process.stdout.write(JSON.stringify({ ...item, orderDigest }))
