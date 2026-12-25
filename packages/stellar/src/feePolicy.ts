import { CheckoutError } from './errors.ts'
import type { Network } from './identity.ts'

/**
 * Per-network transaction fee, reserve, liability, sponsorship, and gross-debit
 * ceilings enforced consistently across build, simulate, funding re-check, and
 * XDR inspection. All monetary values are integer stroops (1 XLM = 10_000_000).
 */
export interface FeePolicy {
  readonly network: Network
  readonly inclusionFeeStroops: bigint
  readonly maxInclusionFeeStroops: bigint
  readonly maxResourceFeeStroops: bigint
  readonly maxCombinedFeeStroops: bigint
  readonly maxGrossDebitStroops: bigint
  readonly minBaseReserveStroops: bigint
  readonly freshAccountReserveMultiplier: bigint
  readonly maxSubentries: number
  readonly maxSponsorshipCount: number
}

export const NETWORK_FEE_POLICIES: Readonly<Record<Network, FeePolicy>> = Object.freeze({
  testnet: Object.freeze({
    network: 'testnet',
    inclusionFeeStroops: 100n,
    maxInclusionFeeStroops: 100_000n,
    maxResourceFeeStroops: 9_900_000n,
    maxCombinedFeeStroops: 10_000_000n,
    maxGrossDebitStroops: 10_000_000_000n,
    minBaseReserveStroops: 1n,
    freshAccountReserveMultiplier: 2n,
    maxSubentries: 1000,
    maxSponsorshipCount: 1000,
  }),
  mainnet: Object.freeze({
    network: 'mainnet',
    inclusionFeeStroops: 100n,
    maxInclusionFeeStroops: 100_000n,
    maxResourceFeeStroops: 5_000_000n,
    maxCombinedFeeStroops: 5_100_000n,
    maxGrossDebitStroops: 500_000_000n,
    minBaseReserveStroops: 5_000_000n,
    freshAccountReserveMultiplier: 2n,
    maxSubentries: 1000,
    maxSponsorshipCount: 1000,
  }),
})

export function feePolicyFor(network: Network): FeePolicy {
  if (!Object.prototype.hasOwnProperty.call(NETWORK_FEE_POLICIES, network)) {
    throw new CheckoutError('UntrustedNetwork')
  }
  return NETWORK_FEE_POLICIES[network]
}

export function assertFeeBounds(
  policy: FeePolicy,
  totalFee: bigint,
  resourceFee: bigint,
  error: CheckoutError = new CheckoutError('SimulationFailed'),
): void {
  if (totalFee <= 0n || resourceFee <= 0n || resourceFee >= totalFee) {
    throw error
  }
  const inclusionFee = totalFee - resourceFee
  if (
    inclusionFee <= 0n ||
    inclusionFee > policy.maxInclusionFeeStroops ||
    resourceFee > policy.maxResourceFeeStroops ||
    totalFee > policy.maxCombinedFeeStroops
  ) {
    throw error
  }
}

export function computeSpendable(
  balance: bigint,
  reserve: bigint,
  subentries: number,
  sponsoring: number,
  sponsored: number,
  sellingLiabilities: bigint,
  policy: FeePolicy,
): bigint {
  if (
    balance < 0n ||
    reserve < policy.minBaseReserveStroops ||
    sellingLiabilities < 0n ||
    !Number.isSafeInteger(subentries) || subentries < 0 || subentries > policy.maxSubentries ||
    !Number.isSafeInteger(sponsoring) || sponsoring < 0 || sponsoring > policy.maxSponsorshipCount ||
    !Number.isSafeInteger(sponsored) || sponsored < 0 || sponsored > policy.maxSponsorshipCount
  ) {
    throw new CheckoutError('SimulationFailed')
  }
  const reservedUnits = 2n + BigInt(subentries) + BigInt(sponsoring) - BigInt(sponsored)
  return balance - reserve * reservedUnits - sellingLiabilities
}

export function assertGrossDebitWithinPolicy(
  policy: FeePolicy,
  itemTotal: bigint,
  fee: bigint,
  available: bigint,
): void {
  if (itemTotal < 0n || fee <= 0n || fee > policy.maxCombinedFeeStroops) {
    throw new CheckoutError('SimulationFailed')
  }
  const grossDebit = itemTotal + fee
  if (grossDebit > policy.maxGrossDebitStroops) {
    throw new CheckoutError('SimulationFailed')
  }
  if (grossDebit > available) {
    throw new CheckoutError('InsufficientFunds')
  }
}

export function feePolicySummary(network: Network) {
  const policy = feePolicyFor(network)
  return {
    inclusionFeeStroops: policy.inclusionFeeStroops.toString(),
    maxInclusionFeeStroops: policy.maxInclusionFeeStroops.toString(),
    maxResourceFeeStroops: policy.maxResourceFeeStroops.toString(),
    maxCombinedFeeStroops: policy.maxCombinedFeeStroops.toString(),
    maxGrossDebitStroops: policy.maxGrossDebitStroops.toString(),
    minBaseReserveStroops: policy.minBaseReserveStroops.toString(),
    freshAccountReserveMultiplier: policy.freshAccountReserveMultiplier.toString(),
    maxSubentries: policy.maxSubentries,
    maxSponsorshipCount: policy.maxSponsorshipCount,
  }
}
