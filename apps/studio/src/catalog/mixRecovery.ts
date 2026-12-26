import { trustSnapshot } from '../receipts/verify'
import { Dexie, type Table } from 'dexie'
import { assetOrderDigest } from '@stemproof/stellar'
import { licenseOrderDigest, licenseTermsDigest } from '@stemproof/generated/stemproof.js'
import { arrangementProfile } from '../../../../packages/stellar/src/deployment'
import { validateBrief } from './brief'
import { decryptBackup, encryptBackup, fromBase64, toBase64 } from '../workspace/recoveryExport'
import type { Saved } from './arrangement'

const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const hex = (bytes: Uint8Array) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('')
class MixOrders extends Dexie {
  orders!: Table<Saved, string>
  constructor() {
    super('stemproof-arrangement')
    this.version(1).stores({ orders: 'txHash,account' })
  }
}
export const db = new MixOrders()
export const history = (account: string) => db.orders.where('account').equals(account).reverse().sortBy('created')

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
    (purchase.asset ? assetOrderDigest(purchase) : hex(licenseOrderDigest(enc(purchase)))) !== digest ||
    privateTerms.some(
      (terms, i) =>
        terms.campaignId !== brief.campaignId ||
        terms.recipientId !== brief.recipientId ||
        hex(licenseTermsDigest(enc(terms))) !== purchase.items[i]?.terms,
    )
  )
    throw Error('Invalid purchase details. Check the wallet and recovery file.')
  // Never import a claimed settlement or overwrite a local receipt.
  await db.transaction('rw', db.orders, async () => {
    const existing = await db.orders.get(txHash)
    if (existing) {
      if (existing.digest !== digest || existing.account !== account) throw Error('Conflicting local order.')
      // Keep recovered evidence for the verifier without promoting the purchase to settled.
      if (proof && !existing.proof) await db.orders.update(txHash, { proof })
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
      ...(data.settlementMode === 'plaintext' || data.settlementMode === 'confidential' ? { settlementMode: data.settlementMode } : {}),
      ...(typeof data.viewKeyRef === 'string' ? { viewKeyRef: data.viewKeyRef } : {}),
      ...(typeof data.zkProofRef === 'string' ? { zkProofRef: data.zkProofRef } : {}),
      ...(proof ? { proof } : {}),
      ...(artists ? { artists } : {}),
      ...(titles ? { titles } : {}),
    })
  })
}
