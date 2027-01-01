import { CATALOG } from '../../../../packages/stellar/src/deployment'
import { hasDelegateKey } from '../../../../packages/stellar/src/delegateKeystore'
import { registerPayment } from '../../../../packages/stellar/src/registerPayment'
import {
  agentTermsDigest,
  computeV4SaOrderDigest,
  isContractAllowed,
  readOnChainBalance,
  submitDelegatedCheckoutV4,
} from '../../../../packages/stellar/src/smartAccountTx'
import type { AgentSessionRecord } from '../../../../packages/stellar/src/smartAccountWallet'
import type { PayoutWallet } from '../../../../packages/stellar/src/wallet'
import type { Session } from '../audio/arrange'
import { db } from '../orders/db'
import { assetSymbolFor, formatAssetWithSymbol } from '../orders/money'
import {
  fetchV4SaOfferings,
  PreBroadcastError,
  procureStemWithX402,
  VerifyingProcurementError,
  type AgentFetch,
} from './agentClient'
import { loadStems, quoteMix, x402BlockReason } from './agentMix'
import { assertDelegateActive, finishPayment, reservePayment } from './paymentRecovery'
import type { Option } from './selection'

export async function executeSupervisorAgentPurchase({
  selected,
  activeSession,
  quote,
  wallet,
  account,
  agentPay,
  signal,
  onStatus,
  onRefresh,
}: {
  selected: { option: Option; session: Session }
  activeSession: AgentSessionRecord
  quote: ReturnType<typeof quoteMix>
  wallet: PayoutWallet
  account: string | undefined
  agentPay: AgentFetch
  signal: AbortSignal
  onStatus: (message: string) => void
  onRefresh: () => void
}): Promise<void> {
  const rows = selected.option.rows
  const campaign = await db.smartAccounts.get(activeSession.smartAccount)
  const accountAssetSymbol = campaign ? (campaign.assetSymbol ?? assetSymbolFor({ asset: campaign.asset })) : undefined
  const checked = quoteMix(rows, selected.session, await loadStems(agentPay, signal), activeSession.smartAccount, {
    account,
    accountAssetSymbol,
  })
  if (
    checked.blocked ||
    checked.total !== quote.total ||
    checked.due.length !== quote.due.length ||
    checked.due.some((row, i) => row !== quote.due[i])
  ) {
    onRefresh()
    throw Error(checked.blocked || 'Purchases changed. Check the new total before continuing.')
  }
  const plan = {
    wallet: wallet.account,
    smartAccount: activeSession.smartAccount,
    sources: rows.map(r => r.grant.source),
    tracks: selected.session.tracks,
    clips: checked.clips,
  }
  const key = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(plan)))
  const id = Array.from(new Uint8Array(key), b => b.toString(16).padStart(2, '0')).join('')
  const savePlan = () => db.transaction('rw', db.agentMixes, async () => {
    if (!(await db.agentMixes.get(id))) await db.agentMixes.add({ ...plan, id, created: Date.now() })
  })
  signal.throwIfAborted()
  if (!checked.due.length) {
    await savePlan()
    location.hash = 'library'
    return
  }
  const ineligible = checked.due.map(row => x402BlockReason(row, account, accountAssetSymbol)).find(Boolean)
  if (ineligible) throw Error(ineligible)
  if (!campaign) throw Error('Open the campaign passkey account before purchasing.')
  if (!await hasDelegateKey(activeSession.delegatePubkey))
    throw Error('No browser signing key found for this delegate. Open Campaigns and add a delegate to the passkey account.')
  if (!await isContractAllowed(activeSession.smartAccount, CATALOG.checkout, CATALOG))
    throw Error('This smart account uses an older checkout allowlist. Deploy a new campaign passkey smart account in Campaigns to run verified agent purchases.')
  const { offerings } = await fetchV4SaOfferings(signal, agentPay)
  const chosen = checked.due.map(target => {
    const targetAsset = target.grant.asset ?? target.grant.nativeSac
    const offering = offerings.find(o => o.grant.source === target.grant.source &&
      o.grant.minPrice === target.grant.minPrice && o.grant.asset === targetAsset &&
      o.grant.asset === campaign.asset &&
      o.title === target.title && o.artistName === target.artistName)
    if (!offering) throw Error('No matching x402 license for ' + target.title + '. No payment was sent.')
    return offering
  })
  const first = chosen[0]!
  await assertDelegateActive(activeSession.smartAccount, activeSession.delegatePubkey)
  // Check live balance before creating an HTTP 402 challenge row so unfunded attempts never lock stems.
  onStatus('Checking smart account balance…')
  const balance = await readOnChainBalance(activeSession.smartAccount, first.grant.asset, CATALOG).catch(() => null)
  if (balance !== null && balance < checked.total) {
    const symbol = assetSymbolFor({ asset: first.grant.asset })
    throw new Error(
      `Smart account balance is ${formatAssetWithSymbol(balance, symbol)} (${formatAssetWithSymbol(checked.total, symbol)} needed). Fund the smart account in Campaigns -> Passkey account first.`,
    )
  }
  const orderIdHex = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
  const items = chosen.map(({ grant, grantSignature }, slot) => ({
    slot, musicianHex: grant.musician, payee: grant.payee, sourceHex: grant.source,
    minPrice: BigInt(grant.minPrice), allowedFlags: grant.allowedFlags, useCode: 1,
    validFrom: BigInt(grant.validFrom), validUntil: BigInt(grant.validUntil),
    agreementDigestHex: grant.agreementDigest, grantSignatureHex: grantSignature,
    price: BigInt(grant.minPrice), grantedFlags: grant.allowedFlags,
    termsHex: agentTermsDigest(campaign.campaignId, orderIdHex, grant.source),
  }))
  const orderDigest = computeV4SaOrderDigest(
    CATALOG.networkId,
    CATALOG.checkout,
    first.grant.asset,
    activeSession.smartAccount,
    orderIdHex,
    items,
  )
  try {
    const paid = await procureStemWithX402({
      session: activeSession,
      stemId: chosen.map(o => o.title).join(' / ').slice(0, 128),
      items: items.map(i => ({ source: i.sourceHex, price: String(i.price), payee: i.payee })),
      idempotencyKey: 'sv-' + orderDigest.slice(0, 24),
      asset: first.grant.asset,
      amountUnits: checked.total.toString(),
      payee: first.grant.payee,
      requiredRightsMask: items.reduce((mask, item) => mask & item.grantedFlags, 1023),
      orderDigest,
      privateOffer: checked.due.some(row => !!(row.grant.allowedFlags & 1024)),
    }, async (challenge, body) => {
      let broadcastStarted = false
      try {
        if (challenge.epoch !== CATALOG.epoch || challenge.checkout !== CATALOG.checkout)
          throw new PreBroadcastError('Unexpected checkout deployment.')
        await savePlan()
        signal.throwIfAborted()
        const settled = await submitDelegatedCheckoutV4(wallet, {
          smartAccountId: activeSession.smartAccount,
          delegatePubkeyHex: activeSession.delegatePubkey,
          assetContractId: challenge.asset,
          orderIdHex,
          items,
          journal: {
            register: hash => registerPayment(challenge.epoch, hash),
            beforeSend: async hash => {
              signal.throwIfAborted()
              if (Date.parse(challenge.expiresAt) <= Date.now()) throw new PreBroadcastError('Challenge expired before submission.')
              await reservePayment({
                smartAccount: activeSession.smartAccount,
                wallet: wallet.account,
                orderId: orderIdHex,
                body,
                proof: { txHash: hash, profile: challenge.epoch, orderId: orderDigest },
              }, activeSession.delegatePubkey)
              broadcastStarted = true
            },
            rejected: async hash => {
              broadcastStarted = false
              await finishPayment(activeSession.smartAccount, hash)
            },
          },
        }, CATALOG, onStatus)
        return {
          txHash: settled.txHash,
          proof: { txHash: settled.txHash, profile: challenge.epoch, orderId: challenge.orderDigest },
        }
      } catch (err) {
        if (!broadcastStarted && !(err instanceof PreBroadcastError)) {
          throw new PreBroadcastError(err instanceof Error ? err.message : String(err))
        }
        throw err
      }
    }, signal, agentPay)
    if (paid?.txHash) await finishPayment(activeSession.smartAccount, paid.txHash)
    location.hash = 'library'
  } catch (e) {
    if (e instanceof VerifyingProcurementError) location.hash = 'library'
    else throw e
  } finally {
    onRefresh()
  }
}
