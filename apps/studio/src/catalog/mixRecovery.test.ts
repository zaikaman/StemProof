import { trustSnapshot } from '../receipts/verify'
import { ARRANGEMENT, HISTORICAL_ARRANGEMENT } from '../../../../packages/stellar/src/deployment'
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { initSync, licenseOrderDigest } from '@stemproof/generated/stemproof.js'
import type { Saved } from './arrangement'
import { matchesOrder } from '../timeline/versionStatus'
import { newBriefIds } from './brief'
import { backupMix, history, restoreMix } from './mixRecovery'

test('encrypted multitrack recovery retains the historical purchase, requires the payer and rechecks settlement', async () => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const read = (name: string) => readFileSync('fixtures/receipts/arrangement/' + name)
  const { purchase, privateTerms, edition } = JSON.parse(read('manifest.json').toString())
  const policy = read('policy.json')
  const order = { purchase, privateTerms, profile: JSON.parse(policy.toString()).epoch }
  const account = purchase.payer
  const saved: Saved = {
    account,
    txHash: edition.transactionHash,
    digest: Buffer.from(licenseOrderDigest(new TextEncoder().encode(JSON.stringify(purchase)))).toString('hex'),
    order,
    ids: purchase.items.map(() => randomUUID()),
    recipe: new Uint8Array(Buffer.from(edition.recipe, 'hex')),
    brief: JSON.parse(read('brief.json').toString()),
    setup: {
      policy: new Uint8Array(policy),
      validators: new Uint8Array(readFileSync('fixtures/trust/validators.toml')),
    },
    expires: Number(JSON.parse(read('attempt.json').toString()).maxTime),
    state: 'settled',
    created: Date.now(),
    artists: purchase.items.map((_: unknown, i: number) => 'Artist ' + (i + 1)),
    titles: purchase.items.map((_: unknown, i: number) => 'Recording ' + (i + 1)),
  }
  const snapshot = trustSnapshot(HISTORICAL_ARRANGEMENT, saved.setup)
  expect(() => trustSnapshot(ARRANGEMENT, saved.setup)).toThrow()
  expect(() => trustSnapshot(HISTORICAL_ARRANGEMENT, {
    ...saved.setup, snapshot, policy: new Uint8Array([...saved.setup.policy, 32]),
  })).toThrow()
  saved.setup.snapshot = snapshot
  const scope = { client: '', campaign: '', brief: saved.brief }
  const { ids, recipe } = saved
  expect(matchesOrder(scope, ids, recipe, saved)).toBe(true)
  expect(matchesOrder({ ...scope, brief: undefined, ids: saved.brief }, ids, recipe, saved)).toBe(true)
  expect(matchesOrder({ ...scope, brief: { ...saved.brief, ...newBriefIds() } }, ids, recipe, saved)).toBe(false)
  expect(matchesOrder({ ...scope, brief: { ...saved.brief, useAt: String(+saved.brief.useAt + 1) } }, ids, recipe, saved)).toBe(false)
  expect(matchesOrder(scope, ids.toReversed(), recipe, saved)).toBe(false)
  expect(matchesOrder(scope, ids, recipe.slice(1), saved)).toBe(false)
  expect(matchesOrder(scope, ids, recipe, { ...saved, state: 'pending' })).toBe(false)
  const password = randomUUID()
  const file = new File([await backupMix(saved, password)], 'purchase.sporder')
  expect(await file.text()).not.toContain(privateTerms[0].agreement)
  await expect(restoreMix(file, password, 'wrong')).rejects.toThrow()
  await expect(restoreMix(file, randomUUID(), account)).rejects.toThrow()
  for (const foreign of [
    { ...order, profile: 'unknown' },
    { ...order, purchase: { ...purchase, networkId: 'ff'.repeat(32) } },
    { ...order, purchase: { ...purchase, checkout: ARRANGEMENT.checkout } },
  ]) {
    const bytes = await backupMix({ ...saved, order: foreign }, password)
    await expect(restoreMix(new File([bytes], 'foreign.sporder'), password, account)).rejects.toThrow()
  }
  const invalid = await backupMix({ ...saved, settlementMode: 'unknown' } as unknown as Saved, password)
  await expect(restoreMix(new File([invalid], 'invalid.sporder'), password, account)).rejects.toThrow('Invalid purchase')
  expect(await history(account)).toHaveLength(0)
  await restoreMix(file, password, account)
  await restoreMix(file, password, account)
  expect(await history(account)).toMatchObject([
    { txHash: saved.txHash, digest: saved.digest, state: 'pending', ids: saved.ids, recipe: saved.recipe, artists: saved.artists, titles: saved.titles },
  ])
  const legacySaved: Saved = { ...saved, txHash: '1'.repeat(64) }
  delete legacySaved.titles
  const legacyFile = new File([await backupMix(legacySaved, password)], 'legacy.sporder')
  await restoreMix(legacyFile, password, account)
  const restored = await history(account)
  expect(restored.find((row) => row.txHash === legacySaved.txHash)?.titles).toBeUndefined()

  // Recording confidential refs updates matching orders and survives backup/restore.
  const { recordOrderRefs, db: mixDb } = await import('./mixRecovery')
  await recordOrderRefs({
    orderId: purchase.orderId,
    txHash: saved.txHash,
    account,
    settlementMode: 'confidential',
    viewKeyRef: '/api/v4/deliveries/' + purchase.orderId + '/view-key',
    zkProofRef: '/api/v4/orders/' + purchase.orderId + '/zk-proof',
  })
  const annotated = (await mixDb.orders.get(saved.txHash))!
  expect(annotated.viewKeyRef).toBe('/api/v4/deliveries/' + purchase.orderId + '/view-key')
  expect(annotated.zkProofRef).toBe('/api/v4/orders/' + purchase.orderId + '/zk-proof')
  const refFile = new File([await backupMix(annotated, password)], 'refs.sporder')
  await mixDb.orders.delete(saved.txHash)
  await restoreMix(refFile, password, account)
  expect(await mixDb.orders.get(saved.txHash)).toMatchObject({
    settlementMode: 'confidential',
    viewKeyRef: '/api/v4/deliveries/' + purchase.orderId + '/view-key',
    zkProofRef: '/api/v4/orders/' + purchase.orderId + '/zk-proof',
  })
})
