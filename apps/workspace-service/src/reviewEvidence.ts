import { TESTNET as policy, arrangementProfile } from '../../../packages/stellar/src/deployment.ts'
import { readFileSync } from 'node:fs'
import type postgres from 'postgres'
import { review, reviewConfidential, verifiedDelivery } from '../../../generated/stemproof.js'
import type { Metadata } from './reviewInput.ts'
import { limits } from '../../../packages/protocolLimits.ts'

const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
const enrollment = readFileSync(
  new URL('../../../fixtures/receipts/arrangement/policy.json', import.meta.url),
  'utf8',
)

export async function licensed(
  sql: postgres.Sql,
  m: Omit<Metadata, 'nonceId' | 'signature'>,
  bytes: Uint8Array,
  master?: Uint8Array,
) {
  if (!m.orderId || !m.orderDigest || !m.txHash || !m.briefJson || !m.reviewKitJson) return
  const [order] = await sql`select ledger from license_orders where payer_wallet=${m.wallet}
    and order_id=${m.orderId} and order_digest=${m.orderDigest} and tx_hash=${m.txHash}`
  if (!order) return
  try {
    const kit = JSON.parse(m.reviewKitJson)
    if (typeof kit.policy !== 'string' || Buffer.byteLength(kit.policy) > limits.record) return
    const setup = JSON.parse(kit.policy)
    if (m.multitrack) {
      const ARRANGEMENT = arrangementProfile(setup.epoch)
      if (
        !master ||
        kit.validators !== validators ||
        setup.protocol !== ARRANGEMENT.protocol ||
        setup.checkout !== ARRANGEMENT.checkout ||
        setup.epoch !== ARRANGEMENT.epoch ||
        setup.deploymentWasmHash !== ARRANGEMENT.deploymentWasmHash ||
        setup.networkPassphrase !== ARRANGEMENT.networkPassphrase ||
        setup.nativeSac !== ARRANGEMENT.nativeSac ||
        setup.firstLedger !== ARRANGEMENT.firstLedger ||
        (setup.signers?.length && kit.policy !== enrollment)
      )
        return
      const checked = JSON.parse(
        verifiedDelivery(master, bytes, Buffer.from(m.briefJson), Buffer.from(kit.policy), Buffer.from(validators)),
      )
      if (
        checked.ledger !== order.ledger ||
        checked.orderDigest !== m.orderDigest ||
        checked.txHash !== m.txHash ||
        checked.orderId !== m.orderId ||
        checked.payer !== m.wallet ||
        checked.recipe !== m.versions[0]?.recipeHex
      )
        return
      return { index: 0, editionDigest: checked.editionDigest as string }
    }
    if (
      kit.validators !== validators ||
      setup.firstLedger !== policy.firstLedger ||
      setup.protocol !== policy.protocol ||
      setup.checkout !== policy.checkout ||
      setup.epoch !== policy.epoch ||
      setup.networkPassphrase !== policy.networkPassphrase ||
      setup.deploymentWasmHash !== policy.deploymentWasmHash ||
      setup.nativeSac !== policy.nativeSac
    )
      return
    const { report, manifest } = JSON.parse(
      review(bytes, undefined, Buffer.from(m.briefJson), Buffer.from(kit.policy), Buffer.from(validators)),
    )
    const index = m.deliveryIndex ?? m.versions.findIndex((v) => v.recipeHex === manifest.edition.recipe)
    if (
      report.overall !== 'pass' ||
      report.context.orderDigest !== m.orderDigest ||
      report.context.ledger !== order.ledger ||
      manifest.edition.transactionHash !== m.txHash ||
      manifest.purchase.orderId !== m.orderId ||
      manifest.edition.recipe !== m.versions[index]?.recipeHex
    )
      return
    return { index, editionDigest: report.context.editionDigest as string }
  } catch {
    return
  }
}

export function confidentialRecipient(receipt:Uint8Array,orderId:string,buyer:string){
  if(receipt.length>limits.conf+limits.proof)return false
  const result=JSON.parse(reviewConfidential(receipt))
  return (
    result.reason === 'VIEW_KEY_MISSING' &&
    result.proofSystem === 'UltraHonk-ZK' &&
    result.orderId === orderId &&
    result.payer === buyer
  )
}
