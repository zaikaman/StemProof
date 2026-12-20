import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import * as wasm from '../../../generated/stemproof.js'
import { encodePcmWav } from '../../../tests/setup/audio-fixtures.ts'
import { encodeArrangement } from '../../studio/src/timeline/recipe.ts'

const encode = value => Buffer.from(JSON.stringify(value))
const sha = value => createHash('sha256').update(value).digest('hex')

export function longRecipe() {
  const masterFrames = 120 * 48000
  return encodeArrangement({ masterFrames, tracks: [0, 1, 2].map(() => ({
    inFrame: 0, outFrame: masterFrames, startFrame: 0, gainQ16: 65536, mute: false,
  })) }, 0)
}

export function audition(recipe, sources, label) {
  const pcm = wasm.renderMix(recipe, ...sources).takePcm()
  const audio = encodePcmWav(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2), 48000, 2)
  return { audio, label, notes: '', recipeHex: Buffer.from(recipe).toString('hex'), durationSeconds: pcm.length / 192000 }
}

// Both paths use the real review API. Only the operator pilot can sign a new
// edition. CI exercises a separate full-length audition alongside signed A.
export async function roundTrip({ base, dir, payer, wav, brief, policy, validators, previews }) {
  const { manifest, report } = JSON.parse(wasm.review(wav, undefined, encode(brief), encode(policy), Buffer.from(validators)))
  assert.equal(report.overall, 'pass')
  const wallet = payer.publicKey()
  async function call(path, body, expected = 200) {
    const response = await fetch(base + '/api/v2/' + path, body ? { method: 'POST', body } : {})
    if (response.status !== expected) {
      const detail = (await response.text()).slice(0, 300)
      assert.equal(response.status, expected, 'Unexpected HTTP status ' + response.status + ': ' + detail)
    }
    return response
  }
  const { nonce, nonceId, message } = await (await call('auth/nonce', encode({
    wallet, resourceId: wallet, action: 'create_review',
  }))).json()
  assert.equal(message, ['StemProof: authorize create_review', wallet, wallet, nonce].join('\n'))
  const sourceProject = crypto.randomUUID()
  const sourceVersions = previews.map(() => crypto.randomUUID())
  const body = new FormData()
  body.set('metadata', JSON.stringify({
    wallet, nonceId, signature: Buffer.from(await payer.signMessage(Buffer.from(message))).toString('hex'),
    projectTitle: 'Production audio review', campaignLabel: brief.label, expiresInHours: 1,
    orderId: manifest.purchase.orderId, orderDigest: report.context.orderDigest, txHash: manifest.edition.transactionHash,
    briefJson: JSON.stringify(brief), reviewKitJson: JSON.stringify({ policy: JSON.stringify(policy), validators }),
    deliverableAllowed: true, deliveryIndex: previews.length - 1,
    versions: previews.map(({ audio, ...v }, i) => ({ versionNumber: i + 1, sourceProject, sourceVersion: sourceVersions[i], ...v })),
  }))
  previews.forEach(({ audio }, i) => body.set('v' + i, new Blob([audio]), 'preview.wav'))
  body.set('deliverable', new Blob([wav]), 'licensed.wav')
  const { token } = await (await call('reviews', body, 201)).json()
  const link = 'reviews/' + token
  const review = await (await call(link)).json()
  assert.equal(review.versions.length, previews.length)
  assert.ok(review.versions.every(v => !('sourceProject' in v) && !('sourceVersion' in v)))
  const proof = await (await call('auth/nonce', encode({ wallet, resourceId: wallet, action: 'list_reviews' }))).json()
  const signature = Buffer.from(await payer.signMessage(Buffer.from(proof.message))).toString('hex')
  const inbox = await (await call('reviews?' + new URLSearchParams({ wallet, nonceId: proof.nonceId, signature }))).json()
  const own = inbox.find(row => row.versions[0]?.id === review.versions[0].id)
  assert.deepEqual(own.versions.map(v => v.sourceVersion), sourceVersions)
  assert.ok(own.versions.every(v => v.sourceProject === sourceProject))
  for (const [i, version] of review.versions.entries()) {
    const audio = await (await call(link + '/versions/' + version.id + '/audio')).arrayBuffer()
    assert.equal(sha(Buffer.from(audio)), sha(previews[i].audio))
  }
  const versionId = review.deliveryVersionId
  assert.equal(versionId, review.versions.at(-1).id)
  await call(link + '/comments', encode({ versionId, authorName: 'Editor', body: 'Checked the ending',
    timestampMs: previews.at(-1).durationSeconds * 1000 - 1 }), 201)
  const decision = await (await call(link + '/decision', encode({ versionId, authorName: 'Editor', decision: 'approved' }))).json()
  assert.equal(decision.status, 'approved')
  const updated = await (await call(link)).json()
  assert(updated.comments.some(comment => comment.versionId === versionId && comment.body === 'Checked the ending'))
  const download = Buffer.from(await (await call(link + '/deliverable')).arrayBuffer())
  assert.equal(sha(download), sha(wav))
  const paths = {}
  for (const [name, bytes] of Object.entries({
    'download.wav': download, 'brief.json': encode(brief), 'policy.json': encode(policy), 'validators.toml': validators,
  })) {
    paths[name] = join(dir, name)
    writeFileSync(paths[name], bytes)
  }
  const cli = process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'
  const native = JSON.parse(execFileSync(cli, ['verify', paths['download.wav'], '--json',
    '--brief', paths['brief.json'], '--policy', paths['policy.json'], '--validators', paths['validators.toml']]))
  assert.deepEqual(native, report)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' })
    await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
    for (const [id, name] of [['brief', 'brief.json'], ['policy', 'policy.json'], ['validators', 'validators.toml'], ['wav-a', 'download.wav']])
      await page.getByTestId(id).setInputFiles(paths[name])
    await page.getByTestId('status-a').filter({ hasText: 'Pass' }).waitFor({ timeout: 30000 })
  } finally { await browser.close() }
  console.log('Downloaded review verified offline in Chromium and CLI', download.length, 'bytes')
}
