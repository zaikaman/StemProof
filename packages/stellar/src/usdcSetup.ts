import { Account, Asset, Networks, Operation, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { USDC_ISSUER } from './assets.ts'
import { CheckoutError } from './errors.ts'

export const TESTNET_HORIZON_URL = 'https://horizon-testnet.stellar.org'
export const DEFAULT_TESTNET_USDC_MIN = 15_000_000n
export const DEFAULT_TESTNET_USDC_TARGET = 20_000_000n
export const TESTNET_USDC_SEND_MAX_MIN = 200_000_000n
const ONE_UNIT = 10_000_000n
const MAX_UNITS = (1n << 64n) - 1n
const MAX_AUTO_SEND_MAX = 20_000_000_000n
const usdcAsset = new Asset('USDC', USDC_ISSUER)

export interface TestnetUsdcStatus {
  funded: boolean
  hasTrustline: boolean
  authorized: boolean
  balanceStroops: bigint
  balance: string
  sequence: string | null
}

export interface TestnetUsdcSetupOptions {
  minStroops?: bigint
  targetStroops?: bigint
}

export type TestnetUsdcSetupResult =
  | { status: 'ready' }
  | { status: 'updated'; hash: string; ledger: number; addedTrustline: boolean; toppedUp: boolean }

export interface BuiltUsdcSetupTx {
  envelopeXdr: string
  needsTrustline: boolean
  needsTopUp: boolean
  targetBalance: string
}

function assertAccount(account: string): void {
  if (!StrKey.isValidEd25519PublicKey(account)) {
    throw new CheckoutError('WalletRefused')
  }
}

function formatUnits(units: bigint): string {
  if (units < 0n || units > MAX_UNITS) throw new Error('Amount exceeds the supported range.')
  const whole = units / ONE_UNIT
  const fraction = (units % ONE_UNIT).toString().padStart(7, '0')
  return `${whole}.${fraction}`
}

function parseUnits(value: string): bigint {
  const match = /^(0|[1-9][0-9]{0,12})(?:\.([0-9]{1,7}))?$/.exec(value)
  if (!match) throw new Error('Unexpected Stellar decimal amount.')
  return BigInt(match[1]!) * ONE_UNIT + BigInt((match[2] ?? '').padEnd(7, '0'))
}

function isUsdcAsset(asset: unknown): boolean {
  return (
    asset instanceof Asset &&
    !asset.isNative() &&
    asset.getCode() === 'USDC' &&
    asset.getIssuer() === USDC_ISSUER
  )
}

interface HorizonAccountResponse {
  sequence?: string
  balances?: Array<{
    asset_type?: string
    asset_code?: string
    asset_issuer?: string
    balance?: string
    selling_liabilities?: string
    is_authorized?: boolean
  }>
}

export async function testnetUsdcStatus(account: string): Promise<TestnetUsdcStatus> {
  assertAccount(account)
  const response = await fetch(`${TESTNET_HORIZON_URL}/accounts/${encodeURIComponent(account)}`, {
    signal: AbortSignal.timeout(15000),
  })
  if (response.status === 404) {
    return {
      funded: false,
      hasTrustline: false,
      authorized: false,
      balanceStroops: 0n,
      balance: '0',
      sequence: null,
    }
  }
  if (!response.ok) {
    throw new Error('Could not check Testnet USDC balance. Try again.')
  }
  const data = (await response.json()) as HorizonAccountResponse
  if (typeof data.sequence !== 'string' || !Array.isArray(data.balances)) {
    throw new Error('Could not read Testnet account state.')
  }
  const line = data.balances.find(
    (entry) =>
      entry.asset_type !== 'native' &&
      entry.asset_code === 'USDC' &&
      entry.asset_issuer === USDC_ISSUER,
  )
  if (!line) {
    return {
      funded: true,
      hasTrustline: false,
      authorized: false,
      balanceStroops: 0n,
      balance: '0',
      sequence: data.sequence,
    }
  }
  const rawBalance = parseUnits(line.balance ?? '0')
  const liabilities = line.selling_liabilities ? parseUnits(line.selling_liabilities) : 0n
  const available = rawBalance > liabilities ? rawBalance - liabilities : 0n
  return {
    funded: true,
    hasTrustline: true,
    authorized: line.is_authorized === true,
    balanceStroops: available,
    balance: line.balance ?? '0',
    sequence: data.sequence,
  }
}

export async function buildTestnetUsdcSetupTx(
  account: string,
  options: TestnetUsdcSetupOptions = {},
): Promise<BuiltUsdcSetupTx | null> {
  const status = await testnetUsdcStatus(account)
  if (!status.funded || !status.sequence) {
    throw new Error('Fund this wallet with Testnet XLM first.')
  }
  if (status.hasTrustline && !status.authorized) {
    throw new Error('This wallet’s Testnet USDC trustline is not authorized.')
  }
  const minStroops =
    options.minStroops !== undefined && options.minStroops > 0n
      ? options.minStroops
      : DEFAULT_TESTNET_USDC_MIN
  const baseTarget = options.targetStroops ?? DEFAULT_TESTNET_USDC_TARGET
  const targetStroops = baseTarget > minStroops ? baseTarget : minStroops
  const needsTrustline = !status.hasTrustline
  const needsTopUp = status.balanceStroops < minStroops && status.balanceStroops < targetStroops
  if (!needsTrustline && !needsTopUp) return null

  const builder = new TransactionBuilder(new Account(account, status.sequence), {
    fee: '1000',
    networkPassphrase: Networks.TESTNET,
  })
  if (needsTrustline) {
    builder.addOperation(Operation.changeTrust({ asset: usdcAsset }))
  }
  if (needsTopUp) {
    const destAmount = targetStroops - status.balanceStroops
    const scaledSendMax = targetStroops * 10n
    const sendMaxStroops = scaledSendMax > TESTNET_USDC_SEND_MAX_MIN ? scaledSendMax : TESTNET_USDC_SEND_MAX_MIN
    if (sendMaxStroops > MAX_AUTO_SEND_MAX) {
      throw new Error('Requested Testnet USDC amount exceeds the automatic setup limit.')
    }
    builder.addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: formatUnits(sendMaxStroops),
        destination: account,
        destAsset: usdcAsset,
        destAmount: formatUnits(destAmount),
        path: [],
      }),
    )
  }
  const tx = builder.setTimeout(60).build()
  return {
    envelopeXdr: tx.toXDR(),
    needsTrustline,
    needsTopUp,
    targetBalance: formatUnits(targetStroops),
  }
}

export function assertUsdcSetupTransaction(account: string, envelopeXdr: string): Transaction {
  assertAccount(account)
  let tx: Transaction
  try {
    tx = new Transaction(envelopeXdr, Networks.TESTNET)
  } catch {
    throw new CheckoutError('ChangedTransaction')
  }
  if (tx.source !== account || tx.operations.length < 1 || tx.operations.length > 2) {
    throw new CheckoutError('ChangedTransaction')
  }
  let sawTrust = false
  let sawSwap = false
  for (const op of tx.operations) {
    if (op.source) throw new CheckoutError('ChangedTransaction')
    if (op.type === 'changeTrust' && !sawTrust && isUsdcAsset(op.line)) {
      sawTrust = true
      continue
    }
    if (
      op.type === 'pathPaymentStrictReceive' &&
      !sawSwap &&
      op.sendAsset instanceof Asset &&
      op.sendAsset.isNative() &&
      isUsdcAsset(op.destAsset) &&
      op.destination === account &&
      op.path.length === 0
    ) {
      const sendMax = parseUnits(op.sendMax)
      const destAmount = parseUnits(op.destAmount)
      if (sendMax <= 0n || sendMax > MAX_AUTO_SEND_MAX || destAmount <= 0n) {
        throw new CheckoutError('ChangedTransaction')
      }
      sawSwap = true
      continue
    }
    throw new CheckoutError('ChangedTransaction')
  }
  return tx
}

function horizonErrorMessage(body: unknown): string {
  const codes =
    body && typeof body === 'object' && 'extras' in body && body.extras && typeof body.extras === 'object'
      ? (body.extras as { result_codes?: { transaction?: string; operations?: string[] } }).result_codes
      : undefined
  const ops = codes?.operations ?? []
  if (ops.includes('op_low_reserve')) {
    return 'Add more Testnet XLM to cover the 0.5 XLM USDC trustline reserve.'
  }
  if (ops.includes('op_underfunded')) {
    return 'Not enough Testnet XLM to swap for Testnet USDC.'
  }
  if (ops.includes('op_over_sendmax') || ops.includes('op_too_few_offers')) {
    return 'Testnet USDC swap liquidity is unavailable right now. Try again later.'
  }
  if (ops.includes('op_not_authorized')) {
    return 'This wallet’s Testnet USDC trustline is not authorized.'
  }
  if (codes?.transaction === 'tx_bad_seq') {
    return 'Account sequence changed. Retry Testnet USDC setup.'
  }
  return 'Testnet USDC setup failed on Horizon. Try again.'
}

export async function submitTestnetSetupTx(signedXdr: string): Promise<{ hash: string; ledger: number }> {
  const response = await fetch(`${TESTNET_HORIZON_URL}/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `tx=${encodeURIComponent(signedXdr)}`,
    signal: AbortSignal.timeout(20000),
  })
  const body = (await response.json().catch(() => null)) as { hash?: string; ledger?: number } | null
  if (!response.ok || typeof body?.hash !== 'string' || typeof body.ledger !== 'number') {
    throw new Error(horizonErrorMessage(body))
  }
  return { hash: body.hash, ledger: body.ledger }
}

export async function ensureTestnetUsdcWithSigner(
  account: string,
  sign: (envelopeXdr: string) => Promise<string>,
  options?: TestnetUsdcSetupOptions,
): Promise<TestnetUsdcSetupResult> {
  const built = await buildTestnetUsdcSetupTx(account, options)
  if (!built) return { status: 'ready' }
  assertUsdcSetupTransaction(account, built.envelopeXdr)
  const signedXdr = await sign(built.envelopeXdr)
  assertUsdcSetupTransaction(account, signedXdr)
  const submitted = await submitTestnetSetupTx(signedXdr)
  return {
    status: 'updated',
    hash: submitted.hash,
    ledger: submitted.ledger,
    addedTrustline: built.needsTrustline,
    toppedUp: built.needsTopUp,
  }
}
