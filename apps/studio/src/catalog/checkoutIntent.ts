import type { Candidate, PayoutWallet, Profile, Purchase } from '@stemproof/stellar'
import { authorize, enc, hex, request } from './api'

/** The collector already accepted the hash. Acquire the cross-device lock
 * directly in signing so a crash cannot leave an apparently unsigned order. */
export async function lockCheckout(
  profile: Profile, purchase: Purchase, candidate: Candidate, wallet: PayoutWallet,
  orderedStemIds: string[],
) {
  const api = 'multiAsset' in profile ? '/api/v4/assets/' : profile.family === 'arrangement' ? '/api/v3/' : '/api/v2/'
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
  const row = await request('intents', enc({ ...input, ...auth }), 'POST', api)
  if (row.state !== 'signing' || row.expectedTxHash !== candidate.txHash ||
      row.payer !== purchase.payer || row.orderDigest !== candidate.digest || !row.intentId)
    throw Error('The workspace did not confirm the payment reservation.')
  return async () => {
    const proof = await authorize(wallet, 'checkout_intent', row.intentId + '/send_started', { api, deployment: profile })
    const started = await request('intents/' + row.intentId + '/transition',
      enc({ payer: purchase.payer, expectedTxHash: candidate.txHash, state: 'send_started', ...proof }), 'POST', api)
    if (started.state !== 'send_started' || started.expectedTxHash !== candidate.txHash)
      throw Error('The workspace did not confirm the payment. Check the order before retrying.')
  }
}
