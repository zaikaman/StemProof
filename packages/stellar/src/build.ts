import {
  Account,
  Address,
  nativeToScVal,
  Operation,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { Client, type StandingItem } from './generated/checkout.ts'
import { encodeCheckoutV4 } from './pqTx.ts'
import { orderAsset, payoutTarget } from './assets.ts'
import { CheckoutError } from './errors.ts'
import { feePolicyFor } from './feePolicy.ts'
import { assertActive, assertProfile, type Profile } from './network.ts'
import type { Purchase } from './types.ts'

function bytes(value: string, length = 32) {
  if (value.length !== 2 * length || !/^[a-f0-9]+$/.test(value)) throw new CheckoutError('InvalidItems')
  return Buffer.from(value, 'hex')
}

function positive(value: string) {
  if (!/^[1-9]\d{0,19}$/.test(value) || BigInt(value) > 0xffffffffffffffffn)
    throw new CheckoutError('InvalidItems')
  return BigInt(value)
}

function nonNegative(value: string) {
  if (!/^(0|[1-9]\d{0,19})$/.test(value) || BigInt(value) > 0xffffffffffffffffn)
    throw new CheckoutError('InvalidItems')
  return BigInt(value)
}

function authorize(call: xdr.InvokeContractArgs, children: xdr.SorobanAuthorizedInvocation[] = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
    subInvocations: children,
  })
}

/** Encode the reviewed public order independently of any wallet or simulation output. */
export function checkoutOperation(p: Purchase, profile: Profile) {
  assertProfile(profile, p)
  return encodeCheckout(p,profile,profile.family === 'arrangement')
}

function encodeCheckout(p: Purchase, profile: Profile, multi: boolean) {
  if (
    !StrKey.isValidEd25519PublicKey(p.payer) ||
    p.items.length < profile.minLicenses || p.items.length > profile.maxLicenses ||
    new Set(p.items.map((i) => i.source)).size !== p.items.length
  )
    throw new CheckoutError('InvalidItems')
  const asset = orderAsset(p)
  const unified = 'multiAsset' in profile
  if (!unified && (asset.contractId !== p.nativeSac || p.items.some(i => i.payeeMuxId != null))) {
    throw new CheckoutError('InvalidItems')
  }
  let paidCount = 0
  let total = 0n
  const items: StandingItem[] = p.items.map((i, slot) => {
    if (i.slot !== slot || (!unified && !StrKey.isValidEd25519PublicKey(i.payee)))
      throw new CheckoutError('InvalidItems')
    const selfOwned = i.payee === p.payer
    if (
      !multi && p.items
        .slice(0, slot)
        .some((y) => !(selfOwned && y.payee === p.payer) && (y.payee === i.payee || y.musician === i.musician))
    )
      throw new CheckoutError('InvalidItems')
    if (
      !/^(0|[1-9]\d{0,19})$/.test(i.validFrom) ||
      BigInt(i.validFrom) >= positive(i.validUntil) ||
      i.useCode !== 1 ||
      !Number.isInteger(i.allowedFlags) || i.allowedFlags < 0 || i.allowedFlags > profile.allowedFlags ||
      !Number.isInteger(i.grantedFlags) || i.grantedFlags < 0 || i.grantedFlags > profile.grantedFlags ||
      (i.allowedFlags >= 1024 && (!profile.privateOffers || selfOwned || i.price !== i.minPrice ||
        i.grantedFlags !== (i.allowedFlags & 1023) || i.musician !== Buffer.from(StrKey.decodeEd25519PublicKey(i.payee)).toString('hex')))
    )
      throw new CheckoutError('InvalidItems')
    let price: bigint
    let minPrice: bigint
    if (selfOwned) {
      minPrice = nonNegative(i.minPrice)
      price = nonNegative(i.price)
      if (price !== 0n) throw new CheckoutError('InvalidItems')
    } else {
      minPrice = positive(i.minPrice)
      price = positive(i.price)
      if (price < minPrice) throw new CheckoutError('PriceTooLow')
      paidCount++
      total += price
    }
    if (i.grantedFlags & ~i.allowedFlags) throw new CheckoutError('PermissionExceeded')
    return {
      slot,
      musician: bytes(i.musician),
      source: bytes(i.source),
      terms: bytes(i.terms),
      payee: payoutTarget(i.payee, i.payeeMuxId).destination,
      price,
      min_price: minPrice,
      allowed_flags: i.allowedFlags,
      granted_flags: i.grantedFlags,
      use_code: i.useCode,
      valid_from: BigInt(i.validFrom),
      valid_until: positive(i.validUntil),
      agreement_digest: bytes(i.agreementDigest),
      grant_signature: bytes(i.grantSignature, 64),
    }
  })
  if (paidCount === 0 || total <= 0n || total > 0xffffffffffffffffn) throw new CheckoutError('InvalidItems')
  const { spec } = new Client({
    contractId: p.checkout,
    networkPassphrase: profile.networkPassphrase,
    rpcUrl: profile.rpcUrl,
  })
  const v4 = profile.manifestVersion === 4 ? encodeCheckoutV4(p, profile).operation.body : undefined
  const root = v4?.type === 'invokeHostFunction' && v4.value.hostFunction.type === 'hostFunctionTypeInvokeContract'
    ? v4.value.hostFunction.invokeContract : new xdr.InvokeContractArgs({
    contractAddress: new Address(p.checkout).toScAddress(),
    functionName: 'checkout',
    args: spec.funcArgsToScVals('checkout', { payer: p.payer, order_id: bytes(p.orderId), items }),
  })
  const transfers = items
    .filter((i) => i.payee !== p.payer)
    .map((i) =>
      authorize(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(asset.contractId).toScAddress(),
          functionName: 'transfer',
          args: [
            new Address(p.payer).toScVal(),
            new Address(i.payee).toScVal(),
            nativeToScVal(i.price, { type: 'i128' }),
          ],
        }),
      ),
    )
  return Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(root),
    auth: [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: authorize(root, transfers),
      }),
    ],
  })
}

export function build(p: Purchase, account: Account, profile: Profile, now = Math.floor(Date.now() / 1000)) {
  assertActive(profile, p)
  if (account.accountId() !== p.payer) throw new CheckoutError('Unauthorized')
  const operation = checkoutOperation(p, profile)
  if (p.items.some((i) => Number(i.validFrom) > now)) throw new CheckoutError('NotYetValid')
  const maxTime = Math.min(now + 900, ...p.items.map((i) => Number(BigInt(i.validUntil) - 1n)))
  if (!Number.isSafeInteger(now) || now < 0 || maxTime <= now) throw new CheckoutError('Expired')
  const policy = feePolicyFor(profile.network)
  return new TransactionBuilder(account, {
    networkPassphrase: profile.networkPassphrase,
    fee: policy.inclusionFeeStroops.toString(),
    timebounds: { minTime: now, maxTime },
  })
    .addOperation(operation)
    .build()
}
