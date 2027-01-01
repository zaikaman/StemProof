import { Buffer } from 'buffer'
import {
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk'
import { CATALOG } from './deployment.ts'
import { feePolicyFor } from './feePolicy.ts'
import { rpcServer, verifiedNetworkHead, type Profile } from './network.ts'
import {
  PreBroadcastError,
  assertSmartAccountWasmHash,
  attachSmartAccountAuth,
  exactHex,
  signVerifyAndSend,
  type PaymentJournal,
} from './smartAccountAuth.ts'
import {
  encodeDelegateAccountSignature,
  normalizeDelegatePubkeyHex,
  readOnChainDelegate,
} from './smartAccountWallet.ts'
import { signWithDelegateKey } from './delegateKeystore.ts'
import type { PayoutWallet } from './wallet.ts'

/**
 * Reads the live SAC token balance held directly by a campaign smart account
 * contract (read-only simulation, zero fee).
 */
export async function readOnChainBalance(
  smartAccountId: string,
  assetContractId: string,
  profile: Profile = CATALOG,
): Promise<bigint | null> {
  if (!StrKey.isValidContract(smartAccountId) || !StrKey.isValidContract(assetContractId)) {
    return null
  }
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const sac = new Contract(assetContractId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(sac.call('balance', new Address(smartAccountId).toScVal()))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    return null
  }
  try {
    return BigInt(scValToNative(sim.result.retval))
  } catch {
    return null
  }
}

export async function isContractAllowed(
  smartAccountId: string,
  targetContractId: string,
  profile: Profile = CATALOG,
): Promise<boolean> {
  if (!StrKey.isValidContract(smartAccountId) || !StrKey.isValidContract(targetContractId)) {
    return false
  }
  const server = rpcServer(profile)
  await verifiedNetworkHead(server, profile)
  const contract = new Contract(smartAccountId)
  const source = new Account(Keypair.random().publicKey(), '0')
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: profile.networkPassphrase,
  })
    .addOperation(contract.call('is_contract_allowed', new Address(targetContractId).toScVal()))
    .setTimeout(60)
    .build()
  const sim = await server.simulateTransaction(tx)
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    return false
  }
  try {
    return Boolean(scValToNative(sim.result.retval))
  } catch {
    return false
  }
}

export interface DelegatedCheckoutV4Item {
  slot: number
  musicianHex: string
  payee: string
  sourceHex: string
  minPrice: bigint
  allowedFlags: number
  useCode: number
  validFrom: bigint
  validUntil: bigint
  agreementDigestHex: string
  grantSignatureHex: string
  price: bigint
  grantedFlags: number
  termsHex: string
}

function uintBytes(value: bigint | number, size: number): Buffer {
  return Buffer.from(BigInt(value).toString(16).padStart(size * 2, '0'), 'hex')
}

function decodePayer32(address: string): Buffer {
  if (StrKey.isValidContract(address)) return Buffer.from(StrKey.decodeContract(address))
  if (StrKey.isValidEd25519PublicKey(address)) return Buffer.from(StrKey.decodeEd25519PublicKey(address))
  throw new Error('Invalid payer address.')
}

function v4GrantDigestBytes(
  networkIdHex: string,
  checkoutId: string,
  assetId: string,
  item: DelegatedCheckoutV4Item,
): Buffer {
  return Buffer.from(
    hash(
      Buffer.concat([
        Buffer.from('StemProof/v4/standing_grant\0'),
        exactHex(networkIdHex, 32, 'networkId'),
        Buffer.from(StrKey.decodeContract(checkoutId)),
        Buffer.from(StrKey.decodeContract(assetId)),
        exactHex(item.musicianHex, 32, 'musician'),
        Buffer.from(StrKey.decodeEd25519PublicKey(item.payee)),
        Buffer.from([0]), // payee_mux_id: None
        exactHex(item.sourceHex, 32, 'source'),
        uintBytes(item.minPrice, 8),
        uintBytes(item.allowedFlags, 2),
        uintBytes(item.useCode, 1),
        uintBytes(item.validFrom, 8),
        uintBytes(item.validUntil, 8),
        exactHex(item.agreementDigestHex, 32, 'agreementDigest'),
        Buffer.from([0]), // pq_key_id: None
      ]),
    ),
  )
}

export function agentTermsDigest(campaignId: string, orderId: string, source: string): string {
  const campaign = /^[a-f0-9]{64}$/.test(campaignId)
    ? exactHex(campaignId, 32, 'campaign')
    : hash(Buffer.from(campaignId))
  return Buffer.from(hash(Buffer.concat([
    Buffer.from('StemProof/v4/agent-terms\0'), campaign,
    exactHex(orderId, 32, 'order'), exactHex(source, 32, 'source'),
  ]))).toString('hex')
}

export function computeV4SaOrderDigest(
  networkIdHex: string,
  checkoutId: string,
  assetId: string,
  payer: string,
  orderIdHex: string,
  items: readonly DelegatedCheckoutV4Item[],
): string {
  const itemDigests = items.map((item) => {
    const grant = v4GrantDigestBytes(networkIdHex, checkoutId, assetId, item)
    return Buffer.from(
      hash(
        Buffer.concat([
          Buffer.from('StemProof/v4/item\0'),
          uintBytes(item.slot, 1),
          grant,
          exactHex(item.termsHex, 32, 'terms'),
          uintBytes(item.price, 8),
          uintBytes(item.grantedFlags, 2),
          Buffer.from([0]), // payee_mux_id: None
          Buffer.from([0]), // pq_key_id: None
        ]),
      ),
    )
  })
  return Buffer.from(
    hash(
      Buffer.concat([
        Buffer.from('StemProof/v4/order\0'),
        exactHex(networkIdHex, 32, 'networkId'),
        Buffer.from(StrKey.decodeContract(checkoutId)),
        Buffer.from(StrKey.decodeContract(assetId)),
        uintBytes(0, 4), // settlement_mode = 0 (plaintext)
        decodePayer32(payer),
        exactHex(orderIdHex, 32, 'orderId'),
        ...itemDigests,
      ]),
    ),
  ).toString('hex')
}

export function encodeStandingItemV4ScVal(item: DelegatedCheckoutV4Item): xdr.ScVal {
  // Soroban requires ScMap keys in strict ASCII lexicographical order.
  const entries: Array<[string, xdr.ScVal]> = [
    ['agreement_digest', xdr.ScVal.scvBytes(exactHex(item.agreementDigestHex, 32, 'agreementDigest'))],
    ['allowed_flags', nativeToScVal(item.allowedFlags >>> 0, { type: 'u32' })],
    ['grant_signature', xdr.ScVal.scvBytes(exactHex(item.grantSignatureHex, 64, 'grantSignature'))],
    ['granted_flags', nativeToScVal(item.grantedFlags >>> 0, { type: 'u32' })],
    ['inline_pq_index', xdr.ScVal.scvVoid()],
    ['min_price', nativeToScVal(item.minPrice, { type: 'u64' })],
    ['musician', xdr.ScVal.scvBytes(exactHex(item.musicianHex, 32, 'musician'))],
    ['payee', new Address(item.payee).toScVal()],
    ['payee_mux_id', xdr.ScVal.scvVoid()],
    ['pq_key_id', xdr.ScVal.scvVoid()],
    ['pq_sig', xdr.ScVal.scvVoid()],
    ['price', nativeToScVal(item.price, { type: 'u64' })],
    ['slot', nativeToScVal(item.slot >>> 0, { type: 'u32' })],
    ['source', xdr.ScVal.scvBytes(exactHex(item.sourceHex, 32, 'source'))],
    ['terms', xdr.ScVal.scvBytes(exactHex(item.termsHex, 32, 'terms'))],
    ['use_code', nativeToScVal(item.useCode >>> 0, { type: 'u32' })],
    ['valid_from', nativeToScVal(item.validFrom, { type: 'u64' })],
    ['valid_until', nativeToScVal(item.validUntil, { type: 'u64' })],
    ['wallet_pq_binding_sig', xdr.ScVal.scvVoid()],
  ]
  return xdr.ScVal.scvMap(
    entries.map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  )
}

export async function executeDelegatedCheckoutV4(
  wallet: PayoutWallet,
  params: {
    smartAccountId: string
    delegatePubkeyHex: string
    assetContractId: string
    orderIdHex: string
    items: readonly DelegatedCheckoutV4Item[]
    journal?: PaymentJournal
  },
  expectedWasmHash: string,
  profile: Profile = CATALOG,
  onStatus?: (message: string) => void,
): Promise<{
  txHash: string
  ledger: number
  orderId: string
  orderDigest: string
  feeStroops: string
}> {
  const pubkeyHex = normalizeDelegatePubkeyHex(params.delegatePubkeyHex)
  if (!StrKey.isValidContract(params.smartAccountId) || !StrKey.isValidContract(params.assetContractId)) {
    throw new PreBroadcastError('Invalid smart account or asset contract ID.')
  }
  const orderIdBytes = exactHex(params.orderIdHex, 32, 'orderId')
  const totalAmount = params.items.reduce((sum, it) => sum + it.price, 0n)
  if (totalAmount <= 0n || params.items.length === 0) {
    throw new PreBroadcastError('Checkout requires at least one paid item.')
  }

  let finalTx: ReturnType<TransactionBuilder['build']>
  let server: rpc.Server
  try {
    server = rpcServer(profile)
    onStatus?.('Checking Stellar Testnet head, allowlist, and balance…')
    const head = await verifiedNetworkHead(server, profile)
    await assertSmartAccountWasmHash(params.smartAccountId, profile, expectedWasmHash)
    const [allowed, grant, currentBalance] = await Promise.all([
      isContractAllowed(params.smartAccountId, profile.checkout, profile),
      readOnChainDelegate(params.smartAccountId, pubkeyHex, profile),
      readOnChainBalance(params.smartAccountId, params.assetContractId, profile),
    ])
    if (!allowed) {
      throw new PreBroadcastError(
        `This smart account does not allowlist the current checkout contract (${profile.checkout.slice(0, 8)}…). Deploy a new campaign passkey smart account to enable verified checkout procurement.`,
      )
    }
    if (!grant || !grant.active) {
      throw new PreBroadcastError('Delegate key is not active on-chain.')
    }
    if (Number(grant.expiresAt) * 1000 <= Date.now()) {
      throw new PreBroadcastError('Delegate grant has expired on-chain.')
    }
    if (totalAmount > grant.maxPerOrder) {
      throw new PreBroadcastError('Order amount exceeds delegate on-chain max per order.')
    }
    if (grant.spent + totalAmount > grant.cap) {
      throw new PreBroadcastError('Order amount exceeds delegate on-chain remaining spend cap.')
    }
    if (currentBalance !== null && currentBalance < totalAmount) {
      throw new PreBroadcastError(
        `Smart account balance is ${Number(currentBalance) / 1e7} (${Number(totalAmount) / 1e7} needed). Fund the smart account in Campaigns -> Passkey account first.`,
      )
    }

    const account = await server.getAccount(wallet.account)
    const savedSeq = account.sequenceNumber()
    const expirationLedger = head.sequence + 100

    const checkoutContract = new Contract(profile.checkout)
    const op = checkoutContract.call(
      'checkout_v4',
      new Address(params.smartAccountId).toScVal(),
      xdr.ScVal.scvBytes(orderIdBytes),
      new Address(params.assetContractId).toScVal(),
      nativeToScVal(0, { type: 'u32' }),
      xdr.ScVal.scvVec(params.items.map(encodeStandingItemV4ScVal)),
      xdr.ScVal.scvVec([]),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVoid(),
    )

    const baseTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
      fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
      networkPassphrase: profile.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(300)
      .build()

    onStatus?.('Simulating delegated checkout_v4…')
    const sim = await server.simulateTransaction(baseTx)
    if (!rpc.Api.isSimulationSuccess(sim)) {
      const rawErr = sim.error || 'Delegated checkout_v4 simulation failed.'
      if (/Error\(Contract,\s*#10\)/.test(rawErr)) {
        throw new PreBroadcastError(
          'Insufficient smart account balance for checkout_v4 (SAC Error #10). Fund the smart account in Campaigns -> Passkey account first.',
        )
      }
      throw new PreBroadcastError(rawErr)
    }
    const assembled = rpc.assembleTransaction(baseTx, sim).build()
    const firstOp = assembled.operations[0]
    if (!firstOp || firstOp.type !== 'invokeHostFunction' || firstOp.func.type !== 'hostFunctionTypeInvokeContract') {
      throw new PreBroadcastError('Unexpected checkout_v4 operation shape.')
    }

    onStatus?.('Signing checkout_v4 with browser agent key…')
    const signedAuth = await attachSmartAccountAuth(
      assembled,
      params.smartAccountId,
      profile.networkId,
      expirationLedger,
      async (payloadHash) => {
        const signature = await signWithDelegateKey(pubkeyHex, payloadHash)
        return encodeDelegateAccountSignature({
          delegatePubkeyHex: pubkeyHex,
          signature,
          nonce: grant.nonce,
        })
      },
    )
    if (signedAuth.length === 0) {
      throw new PreBroadcastError('Transaction did not request authorization from this smart account.')
    }

    onStatus?.('Metering delegated checkout_v4 fee…')
    const inv = firstOp.func.invokeContract
    const freshTx = new TransactionBuilder(new Account(wallet.account, savedSeq), {
      fee: String(feePolicyFor(profile.network).inclusionFeeStroops),
      networkPassphrase: profile.networkPassphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: Address.fromScAddress(inv.contractAddress).toString(),
          function: String(inv.functionName),
          args: inv.args,
          auth: signedAuth,
        }),
      )
      .setTimeout(300)
      .build()
    const resSim = await server.simulateTransaction(freshTx)
    if (!rpc.Api.isSimulationSuccess(resSim)) {
      throw new PreBroadcastError(resSim.error || 'Delegated checkout_v4 authorization simulation failed.')
    }
    finalTx = rpc.assembleTransaction(freshTx, resSim).build()
  } catch (err) {
    if (err instanceof PreBroadcastError) throw err
    throw new PreBroadcastError(err instanceof Error ? err.message : String(err))
  }
  const confirmed = await signVerifyAndSend(wallet, server, finalTx, profile, onStatus, params.journal)
  const orderDigest = computeV4SaOrderDigest(
    profile.networkId,
    profile.checkout,
    params.assetContractId,
    params.smartAccountId,
    params.orderIdHex,
    params.items,
  )
  return {
    txHash: confirmed.txHash,
    ledger: confirmed.ledger,
    orderId: params.orderIdHex,
    orderDigest,
    feeStroops: finalTx.fee,
  }
}

export async function verifyOnChainDelegatedSettlement(
  txHash: string,
  expected: {
    smartAccount: string
    asset: string
    payee: string
    amountUnits: string
    checkout?: string
    orderDigest?: string
    items?: { source: string; payee: string; price: string }[]
  },
  profile: Profile = CATALOG,
): Promise<{ ok: boolean; kind?: 'checkout_v4'; error?: string }> {
  if (!/^[a-f0-9]{64}$/.test(txHash)) {
    return { ok: false, error: 'Invalid transaction hash.' }
  }
  const server = rpcServer(profile)
  const tx = await server.getTransaction(txHash)
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    return { ok: false, error: `Settlement transaction status is ${tx.status}.` }
  }
  if (expected.orderDigest && (tx.returnValue?.type !== 'scvBytes' ||
      Buffer.from(tx.returnValue.bytes.value).toString('hex') !== expected.orderDigest)) {
    return { ok: false, error: 'Settlement did not return the challenged order digest.' }
  }
  const env = tx.envelopeXdr
  const innerTx =
    env.type === 'envelopeTypeTxFeeBump'
      ? env.value.tx.innerTx.value.tx
      : env.type === 'envelopeTypeTx'
        ? env.value.tx
        : null
  if (!innerTx) {
    return { ok: false, error: 'Unsupported settlement transaction envelope.' }
  }
  const expectedAmount = BigInt(expected.amountUnits)
  for (const op of innerTx.operations) {
    if (op.body.type !== 'invokeHostFunction') continue
    const fn = op.body.value.hostFunction
    if (fn.type !== 'hostFunctionTypeInvokeContract') continue
    const invoke = fn.value
    const contractId = Address.fromScAddress(invoke.contractAddress).toString()
    const fnName = String(invoke.functionName)
    const args = invoke.args

    if (expected.checkout && contractId === expected.checkout && fnName === 'checkout_v4' && args.length >= 5) {
      try {
        const payer = String(scValToNative(args[0]!))
        const asset = String(scValToNative(args[2]!))
        const rawItems = scValToNative(args[4]!) as Array<Record<string, unknown>>
        if (payer === expected.smartAccount && asset === expected.asset && Array.isArray(rawItems)) {
          if (expected.items) {
            const matches =
              expected.items.length > 0 &&
              expected.items[0]!.payee === expected.payee &&
              rawItems.length === expected.items.length &&
              rawItems.every((item, i) => {
                if (!item || typeof item !== 'object') return false
                const line = expected.items![i]!
                return (
                  item.source instanceof Uint8Array &&
                  Buffer.from(item.source).toString('hex') === line.source &&
                  item.payee === line.payee &&
                  (typeof item.price === 'bigint' || typeof item.price === 'number' || typeof item.price === 'string') &&
                  String(item.price) === line.price
                )
              })
            if (matches && expected.items.reduce((sum, line) => sum + BigInt(line.price), 0n) === expectedAmount)
              return { ok: true, kind: 'checkout_v4' }
            continue
          }
          const matched = rawItems.length === 1 && rawItems.some((item) => {
            if (!item || typeof item !== 'object') return false
            const payee = String(item.payee ?? '')
            const price = item.price !== undefined ? BigInt(item.price as bigint | number | string) : -1n
            return payee === expected.payee && price === expectedAmount
          })
          if (matched) return { ok: true, kind: 'checkout_v4' }
        }
      } catch {
        continue
      }
    }
  }
  return {
    ok: false,
    error: 'On-chain transaction does not match the challenged checkout_v4.',
  }
}
