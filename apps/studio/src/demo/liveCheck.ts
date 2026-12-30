import {
  ARRANGEMENT_V4,
  CheckoutError,
  Keypair,
  Transaction,
  appliedAttempt,
  broadcast,
  paymentSummary,
  rpcServer,
  simulate,
  testnetBalance,
  testnetContractUrl,
  testnetTxUrl,
  verifiedNetworkHead,
  type Purchase,
  type SignedOrder,
} from '@stemproof/stellar'
import orderA from '../../../../fixtures/orbit/receipts/a/order.json'

const LIVE_CHECK_AGREEMENT =
  'Controlled StemProof live ephemeral Testnet check using a disposable in-memory burner keypair.'
const PART_LABELS = ['Drums', 'Bass', 'Keys'] as const
const FRIENDBOT_URL = 'https://friendbot.stellar.org/'
const POLL_DELAYS_MS = [1500, 2000, 2000, 2000, 2500, 2500, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000]
const FUNDING_POLL_DELAYS_MS = [2000, 2500, 3000]

export type LiveCheckStage =
  | 'creating-key'
  | 'funding'
  | 'simulating'
  | 'signing'
  | 'broadcasting'
  | 'confirming'

export interface LiveCheckTransfer {
  slot: number
  label: string
  payee: string
  price: string
  created: boolean
}

export interface LiveCheckResult {
  txHash: string
  ledger: number
  payer: string
  checkout: string
  orderId: string
  orderDigest: string
  feeStroops: string
  totalStroops: string
  confirmedAt: string
  explorerUrl: string
  contractUrl: string
  transfers: LiveCheckTransfer[]
}

export class LiveCheckError extends Error {
  readonly txHash?: string
  readonly explorerUrl?: string
  constructor(message: string, txHash?: string) {
    super(message)
    this.name = 'LiveCheckError'
    if (txHash && /^[a-f0-9]{64}$/.test(txHash)) {
      this.txHash = txHash
      this.explorerUrl = testnetTxUrl(txHash)
    }
  }
}

export interface LiveCheckOptions {
  onProgress?: (stage: LiveCheckStage) => void
  signal?: AbortSignal
}

interface LiveCheckDigests {
  termsDigest: (raw: Uint8Array) => Uint8Array
  orderDigest: (raw: Uint8Array) => Uint8Array
}

type RpcTransactionRow = Awaited<ReturnType<ReturnType<typeof rpcServer>['_getTransaction']>>

interface LiveCheckDeps {
  isOnline: () => boolean
  nowSec: () => number
  randomBytes: (length: number) => Uint8Array
  createKeypair: () => Keypair
  loadDigests: () => Promise<LiveCheckDigests>
  fundAccount: (account: string, signal: AbortSignal) => Promise<void>
  readBalance: (account: string) => Promise<string | null>
  simulateCheckout: typeof simulate
  broadcastCheckout: typeof broadcast
  getTransaction: (txHash: string, signal: AbortSignal) => Promise<RpcTransactionRow>
  verifyHead: () => Promise<number>
  verifyApplied: typeof appliedAttempt
  summarizePayment: typeof paymentSummary
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
}

const encoder = new TextEncoder()
let wasmDigestsPromise: Promise<LiveCheckDigests> | undefined

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function encodeJson(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value))
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function defaultLoadDigests(): Promise<LiveCheckDigests> {
  if (!wasmDigestsPromise) {
    wasmDigestsPromise = Promise.all([
      import('@stemproof/generated/stemproof.js'),
      import('@stemproof/wasm-source'),
    ])
      .then(async ([wasm, source]) => {
        wasm.initSync({ module: await source.loadWasmModule() })
        return {
          termsDigest: (raw: Uint8Array) => wasm.licenseTermsDigest(raw),
          orderDigest: (raw: Uint8Array) => wasm.licenseOrderDigest(raw),
        }
      })
      .catch((error) => {
        wasmDigestsPromise = undefined
        throw error
      })
  }
  return wasmDigestsPromise
}

async function defaultFundAccount(account: string, signal: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(15_000)
  const stop = AbortSignal.any([signal, timeout])
  let response: Response
  try {
    response = await fetch(FRIENDBOT_URL + '?addr=' + encodeURIComponent(account), {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: stop,
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new LiveCheckError(
      'Could not reach Stellar Testnet Friendbot. Check your connection or open the hosted site instead of the offline replay server.',
    )
  }
  if (response.status === 429) {
    throw new LiveCheckError(
      'Friendbot is rate-limiting requests right now. Wait a minute and try again, or keep using the instant replay above.',
    )
  }
  if (!response.ok) {
    throw new LiveCheckError(
      `Friendbot could not fund the disposable Testnet account (HTTP ${response.status}). The instant replay above still works.`,
    )
  }
}

function readableCheckoutError(error: unknown, txHash?: string): LiveCheckError {
  if (error instanceof LiveCheckError) return error
  if (error instanceof CheckoutError) {
    switch (error.code) {
      case 'UntrustedNetwork':
        return new LiveCheckError(
          'Could not verify the live Stellar Testnet deployment or current ledger clock. Check your system clock and connection.',
          txHash,
        )
      case 'InsufficientFunds':
        return new LiveCheckError(
          'The disposable Testnet account balance was not yet visible or sufficient after funding. Try again in a minute.',
          txHash,
        )
      case 'Expired':
        return new LiveCheckError(
          'The demo standing grants or transaction window expired before submission.',
          txHash,
        )
      case 'NotYetValid':
        return new LiveCheckError('A demo standing grant is not valid yet at your clock time.', txHash)
      case 'RestoreRequired':
        return new LiveCheckError(
          'The Testnet checkout contract requires ledger restoration before accepting a new order.',
          txHash,
        )
      case 'UnknownOutcome':
        return new LiveCheckError(
          'Transaction outcome could not be confirmed automatically. Check the hash on Stellar Expert before retrying.',
          txHash,
        )
      default:
        return new LiveCheckError(error.message, txHash)
    }
  }
  return new LiveCheckError(
    error instanceof Error && error.message
      ? error.message
      : 'Live Testnet check failed. The instant replay above still works.',
    txHash,
  )
}

function defaultDeps(): LiveCheckDeps {
  return {
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    nowSec: () => Math.floor(Date.now() / 1000),
    randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
    createKeypair: () => Keypair.random(),
    loadDigests: defaultLoadDigests,
    fundAccount: defaultFundAccount,
    readBalance: (account) => testnetBalance(account),
    simulateCheckout: simulate,
    broadcastCheckout: broadcast,
    verifyHead: async () => (await verifiedNetworkHead(rpcServer(ARRANGEMENT_V4), ARRANGEMENT_V4)).sequence,
    getTransaction: async (txHash, signal) => {
      signal.throwIfAborted()
      return rpcServer(ARRANGEMENT_V4)._getTransaction(txHash)
    },
    verifyApplied: appliedAttempt,
    summarizePayment: paymentSummary,
    sleep: sleepWithAbort,
  }
}

function buildFreshPurchase(
  payerKeypair: Keypair,
  digests: LiveCheckDigests,
  randomBytes: (length: number) => Uint8Array,
  now: number,
): Purchase {
  const sourceOrder = orderA.purchase
  if (
    sourceOrder.networkId !== ARRANGEMENT_V4.networkId ||
    sourceOrder.checkout !== ARRANGEMENT_V4.checkout ||
    sourceOrder.nativeSac !== ARRANGEMENT_V4.nativeSac ||
    sourceOrder.asset !== ARRANGEMENT_V4.nativeSac
  ) {
    throw new LiveCheckError('The demo standing grants do not match the active Testnet contract.')
  }
  if (
    sourceOrder.items.some(
      (item) => now < Number(item.validFrom) || now >= Number(item.validUntil),
    )
  ) {
    throw new LiveCheckError(
      'The demo standing grants are outside their UTC validity window. Use the historical replay above.',
    )
  }

  const orderId = toHex(randomBytes(32))
  const campaignId = toHex(randomBytes(32))
  const recipientId = toHex(randomBytes(32))
  const editor = toHex(new Uint8Array(payerKeypair.rawPublicKey()))

  const items = sourceOrder.items.map((item, slot) => {
    const termsRecord = {
      salt: toHex(randomBytes(32)),
      campaignId,
      recipientId,
      editor,
      useCode: item.useCode,
      validFrom: String(Math.max(now, Number(item.validFrom))),
      validUntil: item.validUntil,
      flags: item.grantedFlags,
      initialRecipe: null,
      agreement: LIVE_CHECK_AGREEMENT,
    }
    return {
      slot,
      musician: item.musician,
      payee: item.payee,
      source: item.source,
      minPrice: item.minPrice,
      allowedFlags: item.allowedFlags,
      useCode: item.useCode,
      validFrom: item.validFrom,
      validUntil: item.validUntil,
      agreementDigest: item.agreementDigest,
      grantSignature: item.grantSignature,
      price: item.price,
      grantedFlags: item.grantedFlags,
      terms: toHex(digests.termsDigest(encodeJson(termsRecord))),
    }
  })

  return {
    networkId: ARRANGEMENT_V4.networkId,
    checkout: ARRANGEMENT_V4.checkout,
    nativeSac: ARRANGEMENT_V4.nativeSac,
    asset: ARRANGEMENT_V4.nativeSac,
    payer: payerKeypair.publicKey(),
    orderId,
    items,
  }
}

export async function executeLiveTestnetCheck(
  options: LiveCheckOptions = {},
  overrides: Partial<LiveCheckDeps> = {},
): Promise<LiveCheckResult> {
  const deps: LiveCheckDeps = { ...defaultDeps(), ...overrides }
  const signal = options.signal ?? new AbortController().signal
  const onProgress = options.onProgress ?? (() => {})

  if (!deps.isOnline()) {
    throw new LiveCheckError(
      'You appear to be offline. The historical Testnet replay above still works offline.',
    )
  }

  const now = deps.nowSec()
  const sourceOrder = orderA.purchase
  if (
    sourceOrder.items.some(
      (item) => now < Number(item.validFrom) || now >= Number(item.validUntil),
    )
  ) {
    throw new LiveCheckError(
      'The demo standing grants are outside their UTC validity window. Use the historical replay above.',
    )
  }

  let submittedHash: string | undefined
  try {
    onProgress('creating-key')
    const digests = await deps.loadDigests()
    signal.throwIfAborted()
    const burner = deps.createKeypair()
    const payer = burner.publicKey()
    const purchase = buildFreshPurchase(burner, digests, deps.randomBytes, now)
    const totalStroops = purchase.items.reduce((sum, item) => sum + BigInt(item.price), 0n)
    const digest = toHex(digests.orderDigest(encodeJson(purchase)))

    onProgress('funding')
    await deps.fundAccount(payer, signal)
    signal.throwIfAborted()

    // Friendbot waits for funding confirmation, but Soroban RPC can lag by one ledger.
    let funded = false
    for (let attempt = 0; attempt <= FUNDING_POLL_DELAYS_MS.length; attempt++) {
      try {
        const balance = await deps.readBalance(payer)
        if (balance !== null && BigInt(balance) >= totalStroops + 10_000_000n) {
          funded = true
          break
        }
      } catch {
        // Retry only the read-only balance visibility check.
      }
      const delay = FUNDING_POLL_DELAYS_MS[attempt]
      if (delay !== undefined) await deps.sleep(delay, signal)
    }
    if (!funded) {
      throw new LiveCheckError(
        'Friendbot accepted funding, but the new Testnet account is not visible on Soroban RPC yet. Wait a minute and try again.',
      )
    }

    onProgress('simulating')
    signal.throwIfAborted()
    const candidate = await deps.simulateCheckout(purchase, digest, ARRANGEMENT_V4)

    onProgress('signing')
    signal.throwIfAborted()
    const tx = new Transaction(candidate.envelopeXdr, ARRANGEMENT_V4.networkPassphrase)
    tx.sign(burner)
    const signedXdr = tx.toXDR()
    const txHash = candidate.txHash

    onProgress('broadcasting')
    signal.throwIfAborted()
    const sent = await deps.broadcastCheckout(ARRANGEMENT_V4, signedXdr, purchase, candidate)
    submittedHash = sent.txHash

    onProgress('confirming')
    const firstLedger = await deps.verifyHead()
    const signedOrder: Pick<SignedOrder, 'purchase' | 'profile'> = {
      profile: ARRANGEMENT_V4.epoch,
      purchase,
    }
    for (const delay of POLL_DELAYS_MS) {
      await deps.sleep(delay, signal)
      signal.throwIfAborted()
      const row = await deps.getTransaction(txHash, signal)
      if (row.status === 'NOT_FOUND') continue
      if (row.status === 'FAILED') {
        throw new LiveCheckError(
          'The Testnet transaction failed on-chain. Inspect the hash on Stellar Expert.',
          txHash,
        )
      }
      if (
        row.latestLedger < firstLedger ||
        !row.ledger ||
        row.ledger < row.oldestLedger ||
        row.ledger > row.latestLedger
      ) {
        continue
      }
      const attempt = deps.verifyApplied(signedOrder, row, digest)
      const summary = deps.summarizePayment(signedOrder, attempt, digest)
      if (summary.transfers.length !== purchase.items.length) {
        throw new LiveCheckError(
          'The confirmed transaction did not contain all expected payouts.',
          txHash,
        )
      }
      return {
        txHash,
        ledger: attempt.ledger ?? row.ledger!,
        payer,
        checkout: ARRANGEMENT_V4.checkout,
        orderId: purchase.orderId,
        orderDigest: digest,
        feeStroops: summary.feeStroops ?? '0',
        totalStroops: totalStroops.toString(),
        confirmedAt: new Date(deps.nowSec() * 1000).toISOString(),
        explorerUrl: testnetTxUrl(txHash),
        contractUrl: testnetContractUrl(ARRANGEMENT_V4.checkout),
        transfers: summary.transfers.map((transfer, index) => ({
          slot: transfer.slot,
          label: PART_LABELS[index] ?? `Stem ${index + 1}`,
          payee: transfer.payee,
          price: transfer.price,
          created: transfer.created,
        })),
      }
    }

    throw new LiveCheckError(
      'Transaction was submitted, but ledger confirmation timed out. Open it on Stellar Expert to check status.',
      txHash,
    )
  } catch (error) {
    if (signal.aborted) {
      throw new LiveCheckError('Live Testnet check cancelled.', submittedHash)
    }
    throw readableCheckoutError(error, submittedHash)
  }
}

export async function runLiveTestnetCheck(options?: LiveCheckOptions): Promise<LiveCheckResult> {
  return executeLiveTestnetCheck(options)
}
