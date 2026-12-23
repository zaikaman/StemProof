import { subject,signDecision } from '../../../packages/ui/src/receipt.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash,createPublicKey,createPrivateKey } from 'node:crypto'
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
export async function roundTrip({ base, dir, payer, wav, brief, policy, validators, previews, rejectPublication = false }) {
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
    versions: previews.map(({ audio: _audio, ...v }, i) => ({ versionNumber: i + 1, sourceProject, sourceVersion: sourceVersions[i], ...v })),
  }))
  previews.forEach(({ audio }, i) => body.set('v' + i, new Blob([audio]), 'preview.wav'))
  body.set('deliverable', new Blob([wav]), 'licensed.wav')
  if (rejectPublication) {
    assert.deepEqual(await (await call('reviews', body, 503)).json(), { error:'Service unavailable' })
    return
  }
  const { id, token } = await (await call('reviews', body, 201)).json()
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
  if(previews.length>1){
    const v1=review.versions[0]
    const changes=await signDecision({...subject(review,v1),decision:'changes_requested',authorName:'Editor',note:'Use the second version'})
    const retry=()=>call(link+'/decision',encode(changes)).then(r=>r.json())
    const [first,again]=await Promise.all([retry(),retry()])
    assert.deepEqual(first,again)
    assert.equal(first.event.editionDigest,null)
    const mismatch=await signDecision({...subject(review,v1),decision:'approved',authorName:'Editor',note:''})
    await call(link+'/decision',encode(mismatch))
    await call(link+'/deliverable',undefined,403)
  }
  const versionId = review.deliveryVersionId
  assert.equal(versionId, review.versions.at(-1).id)
  await call(link + '/comments', encode({ versionId, authorName: 'Editor', body: 'Checked the ending',
    timestampMs: previews.at(-1).durationSeconds * 1000 - 1 }), 201)
  const decision = await (await call(link + '/decision', encode(await signDecision({...subject(review,review.versions.at(-1)), authorName:'Editor',decision:'approved',note:''})))).json()
  assert.equal(decision.event.decision, 'approved')
  assert.equal(decision.event.editionDigest,report.context.editionDigest)
  await call(link+'/previews/'+decision.event.requestId,undefined,403)
  const updated = await (await call(link)).json()
  if(previews.length>1)assert.deepEqual(updated.decisions.map(d=>d.status),['changes_requested','approved','approved'])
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
  const signing=createPrivateKey({format:'der',type:'pkcs8',key:Buffer.from('302e020100300506032b657004220420'+process.env.REVIEW_SIGNING_SEED,'hex')})
  const trusted=encode([createPublicKey(signing).export({format:'der',type:'spki'}).subarray(-32).toString('hex')])
  const evidence=join(dir,'decision.json'),keys=join(dir,'service-keys.json'),audio=join(dir,'preview.wav')
  writeFileSync(evidence,encode(decision))
  writeFileSync(keys,trusted)
  writeFileSync(audio,previews.at(-1).audio)
  const checked=JSON.parse(execFileSync(cli,['decision',evidence,'--keys',keys,'--audio',audio]))
  assert.equal(checked.overall,'pass')
  assert.deepEqual(checked,JSON.parse(wasm.verifyDecision(encode(decision),trusted,previews.at(-1).audio)))
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' })
    await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
    await page.getByText('Check a review decision offline',{exact:true}).click()
    for(const [name,path] of Object.entries({receipt:evidence,keys,audio}))await page.locator('input[name="'+name+'"]').setInputFiles(path)
    await page.getByRole('button',{name:'Check decision',exact:true}).click()
    await page.getByText('Browser signature · pass / Service signature · pass / Preview · pass').waitFor({timeout:10000})
    for (const [id, name] of [['brief', 'brief.json'], ['policy', 'policy.json'], ['validators', 'validators.toml'], ['wav-a', 'download.wav']])
      await page.getByTestId(id).setInputFiles(paths[name])
    await page.getByTestId('status-a').filter({ hasText: 'Pass' }).waitFor({ timeout: 30000 })
  } finally { await browser.close() }
  if (previews.length > 1) {
    const challenge = await (await call('auth/nonce', encode({wallet, resourceId:id, action:'revoke_review'}))).json()
    const revoke = encode({wallet,nonceId:challenge.nonceId,
      signature:Buffer.from(await payer.signMessage(Buffer.from(challenge.message))).toString('hex')})
    await call('reviews/' + id + '/revoke',revoke)
    await call('reviews/' + id + '/revoke',revoke,403)
    await call(link,undefined,410)
    await call(link + '/deliverable',undefined,410)
    assert.equal(sha(download),sha(wav))
  }
  console.log('Downloaded review verified offline in Chromium and CLI', download.length, 'bytes')
}
