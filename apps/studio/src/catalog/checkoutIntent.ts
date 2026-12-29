import type { Candidate, PayoutWallet, Profile, Purchase } from '@stemproof/stellar'
import { authorize, enc, hex, request } from './api'

type CheckoutCapabilities = {
  origin?: string
  network?: string
  networkId?: string
  activeEpoch?: string
  checkoutContract?: string
  nativeSac?: string
  wasmHash?: string
  readiness?: { checkout?: boolean }
  allowedAssets?: { contractId: string }[]
  features?: { usdcSettlement?: boolean; muxedWPayees?: boolean; pqHybrid?: boolean }
}

type CheckoutIntentRow = {
  intentId?: string
  state?: string
  expectedTxHash?: string
  payer?: string
  orderDigest?: string
}

/** The collector already accepted the hash. Acquire the cross-device lock
 * directly in signing so a crash cannot leave an apparently unsigned order. */
export async function lockCheckout(
  profile: Profile, purchase: Purchase, candidate: Candidate, wallet: PayoutWallet,
  orderedStemIds: string[],
) {
  const api = profile.family === 'arrangement' ? '/api/v3/' : '/api/v2/'
  const caps = await request<CheckoutCapabilities>('capabilities', undefined, 'GET', api)
  const asset = purchase.asset ?? profile.nativeSac
  if (profile.status !== 'active' || caps.origin !== location.origin ||
      caps.network !== profile.network || caps.networkId !== profile.networkId ||
      caps.activeEpoch !== profile.epoch || caps.checkoutContract !== profile.checkout ||
      caps.nativeSac !== profile.nativeSac || caps.wasmHash !== profile.deploymentWasmHash ||
      caps.readiness?.checkout !== true)
    throw Error('Testnet checkout is unavailable for this deployment. Refresh and review the order.')
  if (!caps.allowedAssets?.some((a: { contractId: string }) => a.contractId === asset) ||
      (asset !== profile.nativeSac && (!('allowedAssets' in profile) ||
        !profile.allowedAssets.some(id => id === asset) || caps.features?.usdcSettlement !== true)) ||
      (purchase.items.some(i => i.payeeMuxId != null) && caps.features?.muxedWPayees !== true) ||
      (purchase.items.some(i => i.pqKeyId) && caps.features?.pqHybrid !== true))
    throw Error('This Testnet deployment does not support the selected settlement terms.')
  const input = {
    idempotencyKey: candidate.txHash,
    payer: purchase.payer,
    orderId: purchase.orderId,
    orderDigest: candidate.digest,
    expectedTxHash: candidate.txHash,
    accountSequence: candidate.sequence,
    minTime: Number(candidate.minTime),
    maxTime: Number(candidate.maxTime),
    maxFeeStroops: candidate.feeStroops,
    totalAmountUnits: purchase.items.reduce((total, item) => total + BigInt(item.price), 0n).toString(),
    settlementAsset: purchase.asset ?? profile.nativeSac,
    orderedStemIds,
    initialState: 'signing',
  }
  const payloadDigest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc(input))))
  const auth = await authorize(wallet, 'checkout_intent', candidate.txHash, { api, deployment: profile, payloadDigest })
  const row = await request<CheckoutIntentRow>('intents', enc({ ...input, ...auth }), 'POST', api)
  if (row.state !== 'signing' || row.expectedTxHash !== candidate.txHash ||
      row.payer !== purchase.payer || row.orderDigest !== candidate.digest || !row.intentId)
    throw Error('The workspace did not confirm the payment reservation.')
  return async () => {
    const proof = await authorize(wallet, 'checkout_intent', row.intentId + '/send_started', { api, deployment: profile })
    const started = await request<Pick<CheckoutIntentRow, 'state' | 'expectedTxHash'>>('intents/' + row.intentId + '/transition',
      enc({ payer: purchase.payer, expectedTxHash: candidate.txHash, state: 'send_started', ...proof }), 'POST', api)
    if (started.state !== 'send_started' || started.expectedTxHash !== candidate.txHash)
      throw Error('The workspace did not confirm the payment. Check the order before retrying.')
  }
}
