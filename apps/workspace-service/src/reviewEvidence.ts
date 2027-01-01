import { createHash } from "node:crypto"
import type { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { consumeVerifiedNonce, type ChallengeScope } from "./authNonce.ts"
import type { Storage } from "./catalog.ts"
import { complianceProfile, TESTNET as policy, arrangementProfile } from '../../../packages/stellar/src/deployment.ts'
import { readFileSync } from 'node:fs'
import type postgres from 'postgres'
import { reviewCompliance, review, reviewConfidential, verifiedDelivery } from '../../../generated/stemproof.js'
import type { Metadata } from './reviewInput.ts'
import { limits } from '../../../packages/protocolLimits.ts'

const validators = readFileSync(new URL('../../../fixtures/trust/validators.toml', import.meta.url), 'utf8')
const nodes = Buffer.from(validators)
const active = readFileSync(new URL('../../../fixtures/trust/v4-policy.json', import.meta.url))
const sealed = readFileSync(new URL('../../../fixtures/confidential/zk-policy.json', import.meta.url))
const enrollment = readFileSync(
  new URL('../../../fixtures/receipts/arrangement/policy.json', import.meta.url),
  'utf8',
)

export async function licensed(
  sql: postgres.Sql,
  m: Omit<Metadata, 'nonceId' | 'signature'>,
  bytes: Uint8Array,
  master?: Uint8Array,
  prefetchedOrder?: { ledger: number } | null,
) {
  if (!m.orderId || !m.orderDigest || !m.txHash || !m.briefJson || !m.reviewKitJson) return
  const order = prefetchedOrder === undefined
    ? (await sql`select ledger from license_orders where payer_wallet=${m.wallet}
        and order_id=${m.orderId} and order_digest=${m.orderDigest} and tx_hash=${m.txHash}`)[0]
    : prefetchedOrder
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
  let result = JSON.parse(reviewConfidential(receipt, undefined, active, nodes))
  if (result.reason === 'CONFIDENTIAL_MISMATCH')
    result = JSON.parse(reviewConfidential(receipt, undefined, sealed, nodes))
  return (
    result.reason === 'VIEW_KEY_MISSING' &&
    result.proofSystem === 'UltraHonk-ZK' &&
    result.orderId === orderId &&
    result.payer === buyer
  )
}

export function mountCompliance(app: Hono, sql: postgres.Sql, storage: Storage, scope: ChallengeScope) {
  const { networkId, epoch } = complianceProfile
  app.post(
    '/api/v4/orders/:orderId/zk-proof',
    bodyLimit({ maxSize: limits.conf + limits.proof + limits.zkpf }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const orderId = c.req.param('orderId')
      const brief = c.req.header('x-stemproof-brief') ?? ''
      if (
        scope.networkId !== networkId ||
        scope.epoch !== epoch ||
        !/^[a-f0-9]{64}$/.test(orderId) ||
        !/^[a-f0-9]{64}$/i.test(brief)
      )
        return c.json({ error: 'Invalid proof scope' }, 400)
      const data = Buffer.from(await c.req.arrayBuffer())
      const wallet = c.req.header('x-stemproof-wallet') ?? ''
      const auth = {
        wallet,
        nonceId: c.req.header('x-stemproof-nonce') ?? '',
        signature: c.req.header('x-stemproof-signature') ?? '',
        action: 'zk_proof' as const,
        resourceId: orderId,
        payloadDigest: createHash('sha256').update(data).digest('hex'),
      }
      if (!(await consumeVerifiedNonce(sql, auth, scope))) return c.json({ error: 'Unauthorized' }, 403)
      const checked = JSON.parse(reviewCompliance(data, brief, active, nodes))
      if (checked.reason !== 'ZK_PROOF_MATCH' || checked.orderId !== orderId || checked.payer !== wallet)
        return c.json({ error: 'Unverified order' }, 422)
      // Retain only the fixed proof section. A retry must not replace a prior
      // randomized proof or publish anything from the certificate.
      const proof = data.subarray(0, 1220)
      const digest = createHash('sha256').update(proof).digest('hex')
      const key = 'zk/' + networkId + '/' + epoch + '/' + orderId + '.bin'
      await sql.begin(async (tx) => {
        const inserted =
          await tx`insert into zk_order_proofs(network_id,deployment_epoch,order_id,buyer,vk_hash,brief_commitment,proof_sha256,object_key)
        values(${networkId},${epoch},${orderId},${wallet},${checked.vkHash},${checked.briefCommitment},${digest},${key})
        on conflict(network_id,deployment_epoch,order_id) do nothing returning order_id`
        if (inserted.length) await storage.put(key, proof)
      })
      return c.json({ orderId, vkHash: checked.vkHash })
    },
  )
}
