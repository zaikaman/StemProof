import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, test } from 'vitest'
import { initSync, review, validateOrder } from '@stemproof/generated/stemproof.js'
import { Keypair, appliedAttempt } from '@stemproof/stellar'
import { db } from '../orders/db'
import { decodeArrangement } from '../timeline/recipe'
import type { Journal } from '../catalog/payment'
import type { Stem } from '../catalog/api'
import { createRecoveryFile, importRecoveryFile } from './recoveryExport'

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

const read = (path: string) => readFileSync('fixtures/' + path)
const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

function fixtureJournal() {
  const policy = read('trust/policy.json')
  const validators = read('trust/validators.toml')
  const briefBytes = read('briefs/a.json')
  const validatorsBytes = read('trust/validators.toml')
  const { manifest } = JSON.parse(review(read('masters/a.wav'), undefined, briefBytes, policy, validators))
  const { purchase, privateTerms, edition } = manifest
  const order = { purchase, privateTerms, profile: JSON.parse(policy.toString()).epoch }
  const digest = validateOrder(enc(order), policy)
  const txHash = edition.transactionHash
  const attempt = appliedAttempt(order, { ...JSON.parse(read('receipts/a/capture.json').toString()), txHash, feeBump: false }, digest)
  const stems = JSON.parse(read('catalog.json').toString()).slice(0, 3).map((stem: Omit<Stem, 'id' | 'frames' | 'seeded' | 'active'>) => ({
    ...stem, id: stem.grantSignature, frames: 720000, seeded: true, active: true,
  })) as Stem[]
  const journal: Journal = {
    order, brief: JSON.parse(briefBytes.toString()),
    mix: decodeArrangement(new Uint8Array(Buffer.from(edition.recipe, 'hex'))),
    stems, digest, txHash, account: purchase.payer, created: Date.now(), expires: 1900000000,
    attempt, proof: new Uint8Array(read('receipts/a/proof.json')),
    setup: { policy: new Uint8Array(policy), validators: new Uint8Array(validatorsBytes) },
  }
  return { journal, digest, proof: journal.proof, ledger: attempt.ledger }
}

test('exports encrypted private order data, rejects wrong secrets and verifies evidence on import', async () => {
  await db.orders.clear()
  const { journal, digest, proof, ledger } = fixtureJournal()
  try {
    await db.orders.put(journal)
    const result = await createRecoveryFile(journal.account, 'correct horse battery staple')
    const text = await result.blob.text()
    expect(result.name).toMatch(/^stemproof-recovery-[A-Z0-9]{8}-\d{4}-\d{2}-\d{2}\.stemproof$/)
    expect(text).not.toContain(journal.txHash)
    expect(text).not.toContain(journal.digest)
    expect(JSON.parse(text)).toMatchObject({
      format: 'stemproof-recovery/1', wallet: journal.account,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 310000 },
      cipher: { name: 'AES-GCM' },
    })
    await db.orders.clear()
    const file = new File([result.blob], result.name, { type: 'application/json' })
    await expect(importRecoveryFile(file, 'wrong passphrase', journal.account)).rejects.toThrow('Wrong passphrase')
    await expect(importRecoveryFile(file, 'correct horse battery staple', Keypair.random().publicKey()))
      .rejects.toThrow('different wallet')
    expect(await importRecoveryFile(file, 'correct horse battery staple', journal.account))
      .toEqual({ imported: 1, merged: 0, total: 1 })
    const restored = (await db.orders.get(journal.txHash))!
    expect(restored.digest).toBe(digest)
    expect(restored.proof).toEqual(proof)
    expect(restored.masters).toBeUndefined()
    expect(restored.attempt?.ledger).toBe(ledger)
    expect(restored.setup.policy).toEqual(journal.setup.policy)
    expect(restored.setup.validators).toEqual(journal.setup.validators)
    expect(await importRecoveryFile(file, 'correct horse battery staple', journal.account))
      .toEqual({ imported: 0, merged: 1, total: 1 })
  } finally {
    await db.orders.clear()
  }
})

test('rejects a damaged encrypted payload without saving anything', async () => {
  await db.orders.clear()
  const { journal } = fixtureJournal()
  try {
    await db.orders.put(journal)
    const result = await createRecoveryFile(journal.account, 'correct horse battery staple')
    await db.orders.clear()
    const envelope = JSON.parse(await result.blob.text())
    envelope.payload = envelope.payload.slice(0, -4) + 'AAAA'
    const file = new File([JSON.stringify(envelope)], result.name, { type: 'application/json' })
    await expect(importRecoveryFile(file, 'correct horse battery staple', journal.account)).rejects.toThrow()
    expect(await db.orders.count()).toBe(0)
  } finally {
    await db.orders.clear()
  }
})
