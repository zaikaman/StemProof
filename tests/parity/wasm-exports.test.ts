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

test('verifyPublicSettlement verifies v3 and v2 public purchases and rejects invalid inputs', () => {
  const validators = fixture('trust/validators.toml')

  // v3 arrangement
  const v3Manifest = JSON.parse(receipt('manifest.json').toString())
  const v3Attempt = JSON.parse(receipt('attempt.json').toString())
  const v3PolicyBytes = receipt('policy.json')
  const v3Policy = JSON.parse(v3PolicyBytes.toString())
  const v3Proof = receipt('proof.json')
  const v3Purchase = encode(v3Manifest.purchase)
  const v3Result = JSON.parse(
    wasm.verifyPublicSettlement(v3Purchase, v3Policy.epoch, v3Attempt.txHash, v3Proof, v3PolicyBytes, validators, true),
  )
  expect(v3Result.ledger).toBe(v3Attempt.ledger)
  expect(v3Result.txHash).toBe(v3Attempt.txHash)
  expect(v3Result.orderDigest).toBe(hex(wasm.licenseOrderDigest(v3Purchase)))
  expect(Number(v3Result.closeTime)).toBeGreaterThan(0)

  // v2 three-slot
  const v2Order = JSON.parse(fixture('receipts/a/order.json').toString())
  const v2Capture = JSON.parse(fixture('receipts/a/capture.json').toString())
  const v2PolicyBytes = fixture('trust/policy.json')
  const v2Policy = JSON.parse(v2PolicyBytes.toString())
  const v2Proof = fixture('receipts/a/proof.json')
  const v2Purchase = encode(v2Order.purchase)
  const v2Result = JSON.parse(
    wasm.verifyPublicSettlement(v2Purchase, v2Policy.epoch, v2Order.transactionHash, v2Proof, v2PolicyBytes, validators, false),
  )
  expect(v2Result.ledger).toBe(v2Capture.ledger)
  expect(v2Result.txHash).toBe(v2Order.transactionHash)
  expect(v2Result.orderDigest).toBe(hex(wasm.orderDigest(v2Purchase)))

  // Negative cases: wrong epoch, wrong txHash, mutated purchase, tampered bundle, wrong validators, empty/oversized bundle
  expectFailure('POLICY_MISMATCH', () =>
    wasm.verifyPublicSettlement(v3Purchase, 'wrong-epoch', v3Attempt.txHash, v3Proof, v3PolicyBytes, validators, true),
  )
  expectFailure('WRONG_ORDER', () =>
    wasm.verifyPublicSettlement(v3Purchase, v3Policy.epoch, v2Order.transactionHash, v3Proof, v3PolicyBytes, validators, true),
  )
  const mutated = { ...v3Manifest.purchase, orderId: '00'.repeat(32) }
  expectFailure('WRONG_ORDER', () =>
    wasm.verifyPublicSettlement(encode(mutated), v3Policy.epoch, v3Attempt.txHash, v3Proof, v3PolicyBytes, validators, true),
  )
  const tamperedBundle = v3Proof.slice()
  const idx = tamperedBundle.indexOf(0x31)
  tamperedBundle[idx >= 0 ? idx : 0] = tamperedBundle[idx >= 0 ? idx : 0]! ^ 1
  expect(() =>
    wasm.verifyPublicSettlement(v3Purchase, v3Policy.epoch, v3Attempt.txHash, tamperedBundle, v3PolicyBytes, validators, true),
  ).toThrow()
  expectFailure('VALIDATOR_MISMATCH', () =>
    wasm.verifyPublicSettlement(v3Purchase, v3Policy.epoch, v3Attempt.txHash, v3Proof, v3PolicyBytes, Buffer.from('bad'), true),
  )
  expectFailure('LIMIT', () =>
    wasm.verifyPublicSettlement(v3Purchase, v3Policy.epoch, v3Attempt.txHash, new Uint8Array(), v3PolicyBytes, validators, true),
  )
  expectFailure('LIMIT', () =>
    wasm.verifyPublicSettlement(v3Purchase, v3Policy.epoch, v3Attempt.txHash, new Uint8Array(20 * 1024 * 1024 + 1), v3PolicyBytes, validators, true),
  )
})
