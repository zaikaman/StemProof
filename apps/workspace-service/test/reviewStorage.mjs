import { S3Client, CreateBucketCommand, HeadObjectCommand, ListMultipartUploadsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import { Keypair } from '@stellar/stellar-sdk'
import { serve } from '@hono/node-server'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import * as wasm from '../../../generated/stemproof.js'
import { r2Storage, MiB } from '../src/r2.ts'
import { catalog } from '../src/catalog.ts'
import { audition, longRecipe, roundTrip } from './reviewRoundTrip.mjs'
import { generateCanonicalMonoWav } from '../../../tests/setup/audio-fixtures.ts'

export async function checkStorage(sql, dir, port) {
  process.env.REVIEW_SIGNING_SEED=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  const Bucket = 'review-test'
  const client = new S3Client({
    endpoint: 'http://127.0.0.1:' + port, region: 'us-east-1', forcePathStyle: true,
    credentials: { accessKeyId: 'reviewtest', secretAccessKey: process.env.PGTESTPASSWORD },
  })
  try {
    for (let attempt = 0; ; ++attempt) {
      try { await client.send(new CreateBucketCommand({ Bucket })); break }
      catch (e) { if (attempt >= 10) throw e; await wait(500) }
    }
    const storage = r2Storage(client, Bucket)
    const section = readFileSync('fixtures/orbit/compliance/spring.stpf').subarray(0, 1220)
    const Key = 'zk/' + section.subarray(100, 132).toString('hex') + '.bin'
    await storage.put(Key, section)
    assert.equal((await client.send(new HeadObjectCommand({ Bucket, Key }))).ContentType, 'application/octet-stream')
    assert.deepEqual(Buffer.from(await storage.get(Key)), section)
    await storage.remove(Key)
    async function* interrupted() {
      yield Buffer.alloc(9 * MiB)
      throw Error('Source interrupted')
    }
    await assert.rejects(storage.put('interrupted.wav', interrupted()), /Source interrupted/)
    assert.equal((await client.send(new ListMultipartUploadsCommand({ Bucket }))).Uploads?.length ?? 0, 0)
    assert.equal((await client.send(new ListObjectsV2Command({ Bucket }))).KeyCount, 0)

    let consumed = 0
    async function* oversized() {
      const part = Buffer.alloc(8 * MiB)
      for (let i = 0; i < 5; ++i) {
        consumed++
        yield part
      }
    }
    await assert.rejects(storage.put('oversized.wav', oversized()), /size limit/)
    assert.equal(consumed, 4)
    assert.equal((await client.send(new ListMultipartUploadsCommand({ Bucket }))).Uploads?.length ?? 0, 0)
    assert.equal((await client.send(new ListObjectsV2Command({ Bucket }))).KeyCount, 0)

    const app = catalog(sql, storage, 'http://localhost')
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
    await once(server, 'listening')
    try {
      const base = 'http://127.0.0.1:' + server.address().port
      const read = name => readFileSync('fixtures/' + name)
      const source = read('masters/a.wav')
      const brief = JSON.parse(read('briefs/a.json'))
      const policy = JSON.parse(read('trust/policy.json'))
      const validators = read('trust/validators.toml').toString()
      // Exercise the former 42 MiB failure without altering licensed audio or
      // inventing signatures. The extra RIFF chunk is outside signed PCM.
      const wav = Buffer.alloc(60 * MiB)
      source.copy(wav)
      wav.writeUInt32LE(wav.length - 8, 4)
      wav.write('JUNK', source.length)
      wav.writeUInt32LE(wav.length - source.length - 8, source.length + 4)
      const { manifest, report } = JSON.parse(wasm.review(wav, undefined, read('briefs/a.json'),
        read('trust/policy.json'), Buffer.from(validators)))
      assert.equal(report.overall, 'pass')
      const payer = Keypair.random()
      const { purchase, edition } = manifest
      // As in the browser replay, only the disposable database maps the historical
      // order to this test signer. The original signed evidence remains unchanged.
      await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
        values(${purchase.orderId},${payer.publicKey()},${report.context.orderDigest},${edition.transactionHash},
        ${report.context.ledger},'{}',${purchase.items.reduce((n, item) => n + Number(item.price), 0)},'')`
      const long = []
      // Seeds carry an offline audio path that the strict submission schema rejects.
      const templates = JSON.parse(read('catalog.json')).map(({ audio: _audio, ...seed }) => seed)
      for (const [slot, frequency] of [220, 330, 440].entries()) {
        const audio = generateCanonicalMonoWav(120, frequency, 0.2)
        const signer = Keypair.random()
        const now = Math.floor(Date.now() / 1000)
        const grant = {
          ...templates[slot].grant, musician: Buffer.from(signer.rawPublicKey()).toString('hex'), payee: signer.publicKey(),
          source: JSON.parse(wasm.importMono(audio)).digest, validFrom: String(now - 60), validUntil: String(now + 86400),
        }
        const digest = Buffer.from(wasm.standingGrantDigest(Buffer.from(JSON.stringify(grant)))).toString('hex')
        const grantSignature = Buffer.from(signer.signMessage(Buffer.from('StemProof: publish stem\n' + digest))).toString('hex')
        const body = new FormData()
        body.set('metadata', JSON.stringify({ ...templates[slot], grant, grantSignature }))
        body.set('audio', new Blob([audio]), 'stem.wav')
        const res = await fetch(base + '/api/v2/stems', { method: 'POST', body })
        assert.equal(res.status, 201)
        const { id } = await res.json()
        const preview = await fetch(base + '/api/v2/stems/' + id + '/preview')
        assert.equal(preview.status, 200)
        const bytes = Buffer.from(await preview.arrayBuffer())
        const info = JSON.parse(wasm.importMono(bytes))
        assert.equal(info.frames, 120 * 48000)
        assert.notEqual(info.digest, grant.source)
        long.push(bytes.subarray(info.offset, info.offset + info.frames * 2))
        if (slot === 0) {
          const duplicate = await fetch(base + '/api/v2/stems', { method: 'POST', body })
          assert.equal(duplicate.status, 409)
          assert.deepEqual(await duplicate.json(), { error:'Already published' })
          const path = base + '/api/v2/stems/' + id
          for (const key of [payer, signer]) {
            const wallet = key.publicKey()
            const challenge = await (await fetch(base + '/api/v2/auth/nonce', {
              method:'POST', body: JSON.stringify({ wallet, action:'download_original', resourceId:id }),
            })).json()
            const signature = Buffer.from(key.signMessage(Buffer.from(challenge.challengeText))).toString('hex')
            const reqInit = {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: 'publisher', wallet, nonceId: challenge.nonceId, signature }),
            }
            const original = await fetch(path + '/original', reqInit)
            assert.equal(original.status, key === signer ? 200 : 403)
            if (original.ok) assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(audio))
            assert.equal((await fetch(path + '/original', reqInit)).status,403)
          }
        }
      }
      const original = ['drums', 'bass', 'keys'].map(name => read('audio/' + name + '.wav').subarray(44))
      const previews = [
        audition(longRecipe(), long, 'Two-minute audition'),
        audition(Buffer.from(edition.recipe, 'hex'), original, 'Signed historical edition'),
      ]
      const input = { base, dir, payer, wav, brief, policy, validators, previews }
      const objects = async () => (await client.send(new ListObjectsV2Command({ Bucket }))).Contents.map(x => x.Key)
      const prior = await objects()
      await sql`alter table review_versions add constraint reject_second check (version_number <> 2)`
      try {
        await roundTrip({ ...input, rejectPublication:true })
        assert.deepEqual(await objects(),prior)
        assert.equal((await sql`select id from review_links`).length,0)
        assert.equal((await sql`select id from review_uploads`).length,0)
      } finally {
        await sql`alter table review_versions drop constraint reject_second`
      }
      await roundTrip(input)
    } finally {
      server.close()
      server.closeAllConnections()
    }
  } finally { client.destroy() }
}
