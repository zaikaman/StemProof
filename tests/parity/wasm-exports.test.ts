import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import * as wasm from '@stemproof/generated/stemproof.js'
import { importRecording, pack } from '../../apps/studio/src/audio/arrange'

wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const fixture = (path: string) => readFileSync('fixtures/' + path)
const receipt = (path: string) => fixture('receipts/arrangement/' + path)
const encode = (value: unknown) => Buffer.from(JSON.stringify(value))
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

function expectFailure(code: string, call: () => unknown) {
  try {
    call()
  } catch (error) {
    if (!(error instanceof wasm.BindingError)) throw error
    const actual = error.code
    error.free()
    expect(actual).toBe(code)
    return
  }
  throw Error('Expected WASM to reject with ' + code)
}

test('mono export preserves signed samples and peaks include the last partial bucket', () => {
  const samples = [-32768, 100, 32767, -20, -4, -12, 9]
  const pcm = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, i) => pcm.writeInt16LE(sample, i * 2))
  const wav = wasm.monoWav(pcm)
  const { frames, offset, channels } = JSON.parse(wasm.importRecording(wav))
  expect({ frames, offset, channels }).toEqual({ frames: samples.length, offset: 44, channels: 1 })
  expect(Buffer.from(wav.subarray(offset))).toEqual(pcm)
  expect([...wasm.sourcePeaks(pcm, 3)]).toEqual([-32768, 32767, -20, -4, 9, 9])
  expectFailure('PEAK_LIMIT', () => wasm.sourcePeaks(pcm, 0))
  expectFailure('PCM_LENGTH', () => wasm.monoWav(pcm.subarray(1)))
})

test('listening copies remove both campaigns’ private evidence and preserve the exact mix', () => {
  const clean = fixture('audio/mix.wav')
  for (const campaign of ['a', 'b']) {
    const master = fixture('masters/' + campaign + '.wav')
    expect(master.length).toBeGreaterThan(clean.length)
    expect(clean.equals(wasm.listeningWav(master))).toBe(true)
  }
})

test('the arrangement digest authenticates the historical edition and binds its master', () => {
  const raw = receipt('manifest.json')
  const manifest = JSON.parse(raw.toString())
  const { editor, signature } = manifest.edition
  const signed = (digest: Uint8Array) => {
    const message = createHash('sha256').update('Stellar Signed Message:\nStemProof: sign edition\n' + hex(digest)).digest()
    return wasm.verifySignature(Buffer.from(editor, 'hex'), message, Buffer.from(signature, 'hex'))
  }
  expect(signed(wasm.arrangementEditionDigest(raw))).toBe(true)
  const changed = Buffer.from(manifest.edition.masterDigest, 'hex')
  changed[0] = changed[0]! ^ 1
  manifest.edition.masterDigest = hex(changed)
  expect(signed(wasm.arrangementEditionDigest(encode(manifest)))).toBe(false)
})

test('historical delivery releases review identifiers only for the signed audio and matching brief', async () => {
  const raw = receipt('manifest.json')
  const { edition, purchase } = JSON.parse(raw.toString())
  const attempt = JSON.parse(receipt('attempt.json').toString())
  const catalog: { audio: string }[] = JSON.parse(fixture('arrangement-catalog.json').toString())
  const sources = await Promise.all(catalog.map(({ audio }) => importRecording(new File([fixture(audio)], audio))))
  const { packed } = pack({ sources, tracks: [], clips: [] })
  const proof = receipt('proof.json')
  const brief = receipt('brief.json')
  const policy = receipt('policy.json')
  const validators = fixture('trust/validators.toml')
  const wav = wasm.renderArrangement(Buffer.from(edition.recipe, 'hex'), packed)
  const sidecar = wasm.arrangementSidecar(raw, packed, proof)
  expectFailure('PROOF_INCOMPLETE', () => wasm.arrangementSidecar(raw, packed, new Uint8Array()))
  const swapped = packed.slice()
  swapped[swapped.length - 1] = swapped.at(-1)! ^ 1
  expectFailure('SOURCE_MISMATCH', () => wasm.arrangementSidecar(raw, swapped, proof))

  expect(wasm.verifyArrangement(wav, sidecar, brief, policy, validators)).toBe(attempt.ledger)
  expect(JSON.parse(wasm.verifiedDelivery(wav, sidecar, brief, policy, validators))).toEqual({
    ledger: attempt.ledger,
    txHash: attempt.txHash,
    editionDigest: hex(wasm.arrangementEditionDigest(raw)),
    orderDigest: hex(wasm.licenseOrderDigest(encode(purchase))),
    recipe: edition.recipe,
    orderId: purchase.orderId,
    payer: purchase.payer,
  })

  const wrongBrief = fixture('briefs/b.json')
  const changed = wav.slice()
  changed[44] = changed[44]! ^ 1
  for (const verify of [wasm.verifyArrangement, wasm.verifiedDelivery]) {
    expectFailure('CAMPAIGN_MISMATCH', () => verify(wav, sidecar, wrongBrief, policy, validators))
    expectFailure('MASTER_MISMATCH', () => verify(changed, sidecar, brief, policy, validators))
  }
})
