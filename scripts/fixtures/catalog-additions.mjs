// Signs expanded catalog cues with the fixture musician accounts.
// Run only after scripts/fixtures/audio.mjs and with the operator key directory.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import * as wasm from '../../generated/stemproof.js'
import { TESTNET as net } from '../../packages/stellar/src/deployment.ts'

const { Keypair } = createRequire(new URL('../../packages/stellar/package.json', import.meta.url))(
  '@stellar/stellar-sdk',
)
wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const home = process.env.LOCALAPPDATA + '/StemProof/'
const key = (name) =>
  Keypair.fromSecret(
    execFileSync(
      home + 'tools/bin/stellar.exe',
      ['keys', 'show', name, '--config-dir', home + 'standing-v2'],
      { encoding: 'utf8' },
    ).trim(),
  )
const enc = (value) => Buffer.from(JSON.stringify(value))
const hex = (bytes) => Buffer.from(bytes).toString('hex')

const additions = [
  { title: 'Dusty Break', artistName: 'Nia', keyName: 'catalog-nia', slot: 0, file: 'dusty-break', genre: 'Hip-Hop', bpm: 88, musicalKey: 'F minor', energy: 0.62, tags: ['drums', 'boom-bap', 'dusty', 'swing'], price: '25000000', allowedFlags: 127 },
  { title: 'Peak Hour', artistName: 'Nia', keyName: 'catalog-nia', slot: 0, file: 'peak-hour', genre: 'House', bpm: 126, musicalKey: 'A minor', energy: 0.82, tags: ['drums', 'house', 'club', 'four-on-the-floor'], price: '20000000', allowedFlags: 123 },
  { title: 'Half-Time Halls', artistName: 'Maya', keyName: 'standing-0', slot: 0, file: 'half-time-halls', genre: 'Cinematic', bpm: 72, musicalKey: 'D minor', energy: 0.52, tags: ['drums', 'halftime', 'cinematic', 'hall'], price: '40000000', allowedFlags: 95 },
  { title: 'Roundhouse', artistName: 'Mateo', keyName: 'catalog-mateo', slot: 1, file: 'roundhouse', genre: 'Funk', bpm: 110, musicalKey: 'D minor', energy: 0.74, tags: ['bass', 'fingerstyle', 'funk', 'groove'], price: '30000000', allowedFlags: 127 },
  { title: 'Slow Tide', artistName: 'Mateo', keyName: 'catalog-mateo', slot: 1, file: 'slow-tide', genre: 'Lo-Fi', bpm: 84, musicalKey: 'F major', energy: 0.5, tags: ['bass', 'mellow', 'lofi', 'round'], price: '20000000', allowedFlags: 119 },
  { title: 'Golden Chords', artistName: 'Sofia', keyName: 'standing-2', slot: 2, file: 'golden-chords', genre: 'Soul', bpm: 96, musicalKey: 'G major', energy: 0.58, tags: ['keys', 'organ', 'soul', 'warm'], price: '35000000', allowedFlags: 63 },
  { title: 'Glass Pad', artistName: 'Sofia', keyName: 'standing-2', slot: 2, file: 'glass-pad', genre: 'Ambient', bpm: 70, musicalKey: 'C minor', energy: 0.34, tags: ['keys', 'pad', 'ambient', 'slow'], price: '80000000', allowedFlags: 111 },
  { title: 'Rainy Window', artistName: 'Imani', keyName: 'catalog-imani', slot: 2, file: 'rainy-window', genre: 'Lo-Fi', bpm: 92, musicalKey: 'F major', energy: 0.48, tags: ['keys', 'piano', 'rain', 'mellow'], price: '25000000', allowedFlags: 127 },
]
const instruments = ['drums', 'bass', 'keys']
const catalog = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8'))
const titles = new Set(additions.map((item) => item.title))
const base = catalog.filter((seed) => !titles.has(seed.title))
assert(base.length >= 3, 'Original signed catalog seeds are missing')
const { validFrom, validUntil } = base[0].grant
const signed = additions.map((item) => {
  const signer = key(item.keyName)
  const audio = readFileSync('fixtures/audio/' + item.file + '.wav')
  const { digest } = JSON.parse(wasm.importMono(audio))
  const agreement =
    'Controlled testnet demonstration catalog license. Original deterministic synthesis of a synthetic ' +
    instruments[item.slot] + ' recording created for StemProof fixtures; no samples, external performers or third-party compositions. ' +
    'The holder of the signing musician key grants permission to publish "' + item.title + '" by ' + item.artistName +
    ', to distribute finished mixes, to deliver sources to the licensed recipient and to make only the edits marked in the signed grant within the signed window.'
  const grant = {
    networkId: net.networkId,
    checkout: net.checkout,
    nativeSac: net.nativeSac,
    slot: item.slot,
    musician: hex(signer.rawPublicKey()),
    payee: signer.publicKey(),
    source: digest,
    minPrice: item.price,
    allowedFlags: item.allowedFlags,
    useCode: 1,
    validFrom,
    validUntil,
    agreementDigest: hex(wasm.agreementDigest(agreement)),
  }
  const grantDigest = hex(wasm.standingGrantDigest(enc(grant)))
  const signature = signer.signMessage(Buffer.from('StemProof: publish stem\n' + grantDigest, 'utf8'))
  assert(wasm.verifyStandingGrant(enc(grant), Buffer.from(signature)), 'Invalid standing grant ' + item.title)
  return {
    grant,
    agreement,
    grantSignature: hex(signature),
    title: item.title,
    artistName: item.artistName,
    genre: item.genre,
    bpm: item.bpm,
    musicalKey: item.musicalKey,
    energy: item.energy,
    tags: item.tags,
    audio: 'audio/' + item.file + '.wav',
  }
})
for (const seed of base) {
  if (!seed.audio) seed.audio = 'audio/' + instruments[seed.grant.slot] + '.wav'
}
writeFileSync('fixtures/catalog.json', JSON.stringify([...base, ...signed], null, 2) + '\n')
console.log('Signed', signed.length, 'expanded catalog recordings')
