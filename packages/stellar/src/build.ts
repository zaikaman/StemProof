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
import { CheckoutError } from './errors.ts'
import { assertProfile, type Profile } from './network.ts'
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

function authorize(call: xdr.InvokeContractArgs, children: xdr.SorobanAuthorizedInvocation[] = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
    subInvocations: children,
  })
}

/** Encode the reviewed public order independently of any wallet or simulation output. */
export function checkoutOperation(p: Purchase, profile: Profile) {
  assertProfile(profile, p)
  if (
    !StrKey.isValidEd25519PublicKey(p.payer) ||
    p.items.length !== 3 ||
    (['musician', 'source', 'payee'] as const).some((k) => new Set(p.items.map((i) => i[k])).size !== 3)
  )
    throw new CheckoutError('InvalidItems')
  const items: StandingItem[] = p.items.map((i, slot) => {
    if (i.slot !== slot || !StrKey.isValidEd25519PublicKey(i.payee) || i.payee === p.payer)
      throw new CheckoutError('InvalidItems')
    if (
      !/^(0|[1-9]\d{0,19})$/.test(i.validFrom) ||
      BigInt(i.validFrom) >= positive(i.validUntil) ||
      i.useCode !== 1 ||
      ![i.allowedFlags, i.grantedFlags].every((f) => Number.isInteger(f) && f >= 0 && f <= 255)
    )
      throw new CheckoutError('InvalidItems')
    if (positive(i.price) < positive(i.minPrice)) throw new CheckoutError('PriceTooLow')
    if (i.grantedFlags & ~i.allowedFlags) throw new CheckoutError('PermissionExceeded')
    return {
      slot,
      musician: bytes(i.musician),
      source: bytes(i.source),
      terms: bytes(i.terms),
      payee: i.payee,
      price: positive(i.price),
      min_price: positive(i.minPrice),
      allowed_flags: i.allowedFlags,
      granted_flags: i.grantedFlags,
      use_code: i.useCode,
      valid_from: BigInt(i.validFrom),
      valid_until: positive(i.validUntil),
      agreement_digest: bytes(i.agreementDigest),
      grant_signature: bytes(i.grantSignature, 64),
    }
  })
  if (items.reduce((n, i) => n + i.price, 0n) > 0xffffffffffffffffn) throw new CheckoutError('InvalidItems')
  const { spec } = new Client({
    contractId: p.checkout,
    networkPassphrase: profile.networkPassphrase,
    rpcUrl: profile.rpcUrl,
  })
  const root = new xdr.InvokeContractArgs({
    contractAddress: new Address(p.checkout).toScAddress(),
    functionName: 'checkout',
    args: spec.funcArgsToScVals('checkout', { payer: p.payer, order_id: bytes(p.orderId), items }),
  })
  const transfers = items.map((i) =>
    authorize(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(p.nativeSac).toScAddress(),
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
  if (account.accountId() !== p.payer) throw new CheckoutError('Unauthorized')
  const operation = checkoutOperation(p, profile)
  if (p.items.some((i) => Number(i.validFrom) > now)) throw new CheckoutError('NotYetValid')
  const maxTime = Math.min(now + 900, ...p.items.map((i) => Number(BigInt(i.validUntil) - 1n)))
  if (!Number.isSafeInteger(now) || now < 0 || maxTime <= now) throw new CheckoutError('Expired')
  return new TransactionBuilder(account, {
    networkPassphrase: profile.networkPassphrase,
    fee: '100',
    timebounds: { minTime: now, maxTime },
  })
    .addOperation(operation)
    .build()
}
