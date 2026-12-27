import { trustSnapshot } from '../receipts/verify'
import { Dexie, type Table } from 'dexie'
import { licenseOrderDigest, licenseTermsDigest } from '@stemproof/generated/stemproof.js'
import { arrangementProfile } from '../../../../packages/stellar/src/deployment'
import { validateBrief } from './brief'
import { decryptBackup, encryptBackup, fromBase64, toBase64 } from '../workspace/recoveryExport'
import type { Saved } from './arrangement'

const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const hex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')
export type OrderRefs = {
  orderId: string
  txHash?: string
  account: string
  settlementMode?: 'plaintext' | 'confidential'
  viewKeyRef?: string
  zkProofRef?: string
  updatedAt: number
}

const isRemoteRef = (value: string | undefined) => Boolean(value && value.startsWith('/api/'))

class MixOrders extends Dexie {
  orders!: Table<Saved, string>
  orderRefs!: Table<OrderRefs, string>
  constructor() {
    super('stemproof-arrangement')
    this.version(1).stores({ orders: 'txHash,account' })
    this.version(2).stores({ orders: 'txHash,account', orderRefs: 'orderId,txHash,account' })
  }
}
export const db = new MixOrders()
export const history = (account: string) => db.orders.where('account').equals(account).reverse().sortBy('created')

export function rememberOrderRefs(input: {
  orderId: string
  txHash?: string
  account: string
  settlementMode?: 'plaintext' | 'confidential'
  viewKeyRef?: string
  zkProofRef?: string
}): void {
  // Best-effort local index update; never fail a confirmed delivery or server upload.
  void recordOrderRefs(input).catch(() => {
    console.warn('Could not record confidential order metadata locally.')
  })
}

export async function recordOrderRefs(input: {
  orderId: string
  txHash?: string
  account: string
  settlementMode?: 'plaintext' | 'confidential'
  viewKeyRef?: string
  zkProofRef?: string
}): Promise<void> {
  await db.transaction('rw', db.orders, db.orderRefs, async () => {
    const existing = await db.orderRefs.get(input.orderId)
    const txHash = input.txHash ?? existing?.txHash
    const settlementMode = input.settlementMode ?? existing?.settlementMode
    const viewKeyRef =
      input.viewKeyRef && (!isRemoteRef(existing?.viewKeyRef) || isRemoteRef(input.viewKeyRef))
        ? input.viewKeyRef
        : existing?.viewKeyRef
    const zkProofRef =
      input.zkProofRef && (!isRemoteRef(existing?.zkProofRef) || isRemoteRef(input.zkProofRef))
        ? input.zkProofRef
        : existing?.zkProofRef
    const next: OrderRefs = {
      orderId: input.orderId,
      account: input.account,
      updatedAt: Date.now(),
      ...(txHash ? { txHash } : {}),
      ...(settlementMode ? { settlementMode } : {}),
      ...(viewKeyRef ? { viewKeyRef } : {}),
      ...(zkProofRef ? { zkProofRef } : {}),
    }
    await db.orderRefs.put(next)
    const patch: Partial<Saved> = {
      ...(settlementMode ? { settlementMode } : {}),
      ...(viewKeyRef ? { viewKeyRef } : {}),
      ...(zkProofRef ? { zkProofRef } : {}),
    }
    if (Object.keys(patch).length === 0) return
    const target = txHash ? await db.orders.get(txHash) : undefined
    if (target && target.account === input.account) {
      await db.orders.update(target.txHash, patch)
      return
    }
    const matching = await db.orders.where('account').equals(input.account).toArray()
    for (const row of matching) {
      if (row.order.purchase.orderId === input.orderId) {
        await db.orders.update(row.txHash, patch)
      }
    }
  })
}

const format = 'stemproof-multitrack-recovery/1'
export async function backupMix(row: Saved, password: string) {
  const { account, txHash, digest, ids, recipe, brief, order, setup, created, expires, artists, titles } = row
  return encryptBackup(
    account,
    password,
    {
      account,
      txHash,
      digest,
      ids,
      recipe: toBase64(recipe),
      brief,
      order,
      created,
      expires,
      artists,
      titles,
      projectId: row.projectId,
      ...(row.settlementMode ? { settlementMode: row.settlementMode } : {}),
      ...(row.viewKeyRef ? { viewKeyRef: row.viewKeyRef } : {}),
      ...(row.zkProofRef ? { zkProofRef: row.zkProofRef } : {}),
      ...(row.proof ? { evidence: toBase64(row.proof) } : {}),
      sequence: row.sequence,
      quoteHash: row.quoteHash,
      snapshot: setup.snapshot,
      policy: toBase64(setup.policy),
      validators: toBase64(setup.validators),
    },
    format,
  )
}
export async function restoreMix(file: File, password: string, account: string) {
  const data = (await decryptBackup(file, password, account, format)) as Omit<Saved, 'recipe'> & {
    snapshot?: import('@stemproof/stellar').TrustSnapshot
    evidence?: string
    policy: string
    validators: string
    recipe: string
  }
  const { txHash, digest, ids, order, created, expires, artists, titles } = data
  const net = arrangementProfile(order.profile)
  const { networkId, checkout, nativeSac, epoch: profile } = net
  const { purchase, privateTerms } = order
  const brief = validateBrief(data.brief)
  const recipe = fromBase64(data.recipe)
  const proof = data.evidence ? fromBase64(data.evidence) : undefined
  const bytes = { policy: fromBase64(data.policy), validators: fromBase64(data.validators) }
  const setup = { ...bytes, snapshot: trustSnapshot(net, { ...bytes, ...(data.snapshot && { snapshot: data.snapshot }) }) }
  if (
    data.account !== account ||
    purchase.payer !== account ||
    purchase.networkId !== networkId ||
    purchase.checkout !== checkout ||
    purchase.nativeSac !== nativeSac ||
    order.profile !== profile ||
      (data.settlementMode !== undefined && data.settlementMode !== 'plaintext' && data.settlementMode !== 'confidential') ||
    (data.quoteHash !== undefined && data.quoteHash !== txHash) ||
    (data.sequence !== undefined && !/^[1-9]\d{0,18}$/.test(data.sequence)) ||
    !/^[a-f0-9]{64}$/.test(txHash) ||
    !Number.isSafeInteger(created) ||
    !Number.isSafeInteger(expires) ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > net.maxLicenses ||
    ids.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) ||
    (artists !== undefined && (!Array.isArray(artists) || artists.some((a) => typeof a !== 'string'))) ||
    (titles !== undefined && (!Array.isArray(titles) || titles.some((t) => typeof t !== 'string'))) ||
    (recipe[0] !== 2 && recipe[0] !== 3) ||
    recipe.length < 10 ||
    recipe.length !==
      10 +
        7 * recipe[7]! +
        (recipe[0] === 3 ? 22 : 14) * new DataView(recipe.buffer, recipe.byteOffset).getUint16(8) ||
    recipe[6] !== ids.length ||
    purchase.items.length !== ids.length ||
    privateTerms.length !== ids.length ||
    hex(licenseOrderDigest(enc(purchase))) !== digest ||
    privateTerms.some(
      (terms, i) =>
        terms.campaignId !== brief.campaignId ||
        terms.recipientId !== brief.recipientId ||
        hex(licenseTermsDigest(enc(terms))) !== purchase.items[i]?.terms,
    )
  )
    throw Error('Invalid purchase details. Check the wallet and recovery file.')
  // Never import a claimed settlement or overwrite a local receipt.
  await db.transaction('rw', db.orders, db.orderRefs, async () => {
    const localRefs =
      (await db.orderRefs.get(purchase.orderId)) ??
      (await db.orderRefs.where('txHash').equals(txHash).first())
    const settlementMode = data.settlementMode ?? localRefs?.settlementMode
    if (localRefs?.settlementMode && localRefs.settlementMode !== settlementMode)
      throw Error('Conflicting settlement mode in recovery file.')
    const viewKeyRef = typeof data.viewKeyRef === 'string' ? data.viewKeyRef : localRefs?.viewKeyRef
    const zkProofRef = typeof data.zkProofRef === 'string' ? data.zkProofRef : localRefs?.zkProofRef
    const refPatch: Partial<Saved> = {
      ...(settlementMode ? { settlementMode } : {}),
      ...(viewKeyRef ? { viewKeyRef } : {}),
      ...(zkProofRef ? { zkProofRef } : {}),
    }
    const existing = await db.orders.get(txHash)
    if (existing) {
      if (existing.digest !== digest || existing.account !== account) throw Error('Conflicting local order.')
      const updatePatch: Partial<Saved> = {
        ...(proof && !existing.proof ? { proof } : {}),
        ...(settlementMode && !existing.settlementMode ? { settlementMode } : {}),
        ...(viewKeyRef && !existing.viewKeyRef ? { viewKeyRef } : {}),
        ...(zkProofRef && !existing.zkProofRef ? { zkProofRef } : {}),
      }
      if (Object.keys(updatePatch).length > 0) await db.orders.update(txHash, updatePatch)
      return
    }
    await db.orders.add({
      account,
      txHash,
      digest,
      ids,
      order,
      created,
      expires,
      brief,
      recipe,
      setup,
      state: 'pending',
      submissionStage: 'send_started',
      ...(data.sequence && { sequence: data.sequence, quoteHash: txHash }),
      ...(typeof data.projectId === 'string' ? { projectId: data.projectId } : {}),
      ...refPatch,
      ...(proof ? { proof } : {}),
      ...(artists ? { artists } : {}),
      ...(titles ? { titles } : {}),
    })
  })
}
