import { Buffer } from 'buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
  xdr,
} from '@stellar/stellar-sdk'
import type { PayoutWallet } from './wallet.ts'
import { ARRANGEMENT_V4_PQ, ARRANGEMENT_V4_SA } from './deployment.ts'
import {
  SMART_ACCOUNT_WASM_HASH,
  agentTermsDigest,
  attachSmartAccountAuth,
  computeSorobanAuthPayload,
  computeV4SaOrderDigest,
  encodeStandingItemV4ScVal,
  isContractAllowed,
  readOnChainBalance,
  submitAddDelegate,
  submitDelegatedCheckoutV4,
  submitDeploySmartAccount,
  submitFundSmartAccount,
  submitRevokeDelegate,
  verifyOnChainDelegatedSettlement,
  type DelegatedCheckoutV4Item,
} from './smartAccountTx.ts'
import * as delegateKeystore from './delegateKeystore.ts'
import * as networkMod from './network.ts'
import * as smartAccountWallet from './smartAccountWallet.ts'

function makeWallet(kp = Keypair.random()): PayoutWallet {
  return {
    account: kp.publicKey(),
    walletId: 'session',
    walletName: 'Test Wallet',
    sign: async (e: string) => {
      const tx = TransactionBuilder.fromXDR(e, ARRANGEMENT_V4_SA.networkPassphrase)
      if ('sign' in tx) tx.sign(kp)
      return tx.toXDR()
    },
    signContractTx: async (e: string, passphrase: string) => {
      const tx = TransactionBuilder.fromXDR(e, passphrase)
      if ('sign' in tx) tx.sign(kp)
      return tx.toXDR()
    },
    signMessage: async () => '00'.repeat(64),
    signApproval: async () => '00'.repeat(64),
    funded: async () => true,
    balance: async () => '100000000',
    disconnect: async () => {},
  }
}

function makeItem(payee: string): DelegatedCheckoutV4Item {
  return {
    slot: 0,
    musicianHex: '11'.repeat(32),
    payee,
    sourceHex: '22'.repeat(32),
    minPrice: 20_000_000n,
    allowedFlags: 127,
    useCode: 1,
    validFrom: 1n,
    validUntil: 9_999_999_999n,
    agreementDigestHex: '33'.repeat(32),
    grantSignatureHex: '44'.repeat(64),
    price: 20_000_000n,
    grantedFlags: 127,
    termsHex: '55'.repeat(32),
  }
}

function makeSimSuccess(tx: ReturnType<TransactionBuilder['build']>, saId: string, retval: xdr.ScVal = xdr.ScVal.scvVoid()) {
  const op = tx.operations[0]!
  const invoke =
    op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract'
      ? new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(op.func.invokeContract),
          subInvocations: [],
        })
      : undefined
  const auth = invoke
    ? [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
            new xdr.SorobanAddressCredentials({
              address: new Address(saId).toScAddress(),
              nonce: 1n,
              signatureExpirationLedger: 6_450_100,
              signature: xdr.ScVal.scvVoid(),
            }),
          ),
          rootInvocation: invoke,
        }),
      ]
    : []
  const td = new xdr.SorobanTransactionData({
    ext: xdr.SorobanTransactionDataExt.v0(),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 1000,
      diskReadBytes: 100,
      writeBytes: 100,
    }),
    resourceFee: 1000n as never,
  })
  return {
    result: {
      retval,
      auth,
    },
    results: [{ xdr: retval.toXdr('base64'), auth: auth.map((a) => a.toXdr('base64')) }],
    transactionData: td,
    minResourceFee: '1000',
    latestLedger: 6_450_000,
  }
}

function stubRpcBase(walletKp: Keypair) {
  vi.spyOn(networkMod, 'verifiedNetworkHead').mockResolvedValue({
    sequence: 6_450_000,
    closeTime: 1_800_000_000,
    protocolVersion: 30,
  } as never)
  vi.spyOn(rpc.Server.prototype, 'getAccount').mockImplementation(async () => new Account(walletKp.publicKey(), '1'))
  vi.spyOn(rpc.Server.prototype, 'sendTransaction').mockResolvedValue({ status: 'PENDING', hash: '00'.repeat(32) } as never)
  vi.spyOn(rpc.Server.prototype, 'getTransaction').mockResolvedValue({
    status: rpc.Api.GetTransactionStatus.SUCCESS,
    ledger: 6_450_005,
    returnValue: new Address(StrKey.encodeContract(Buffer.alloc(32, 0x66))).toScVal(),
  } as never)
}

describe('smartAccountTx', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('computes distinct hashes for Address (v1) vs AddressV2 (CAP-0071)', () => {
    const contractId = StrKey.encodeContract(Buffer.alloc(32, 0x33))
    const addr = new Address(contractId).toScAddress()
    const creds = new xdr.SorobanAddressCredentials({
      address: addr,
      nonce: 7n,
      signatureExpirationLedger: 6450000,
      signature: xdr.ScVal.scvVoid(),
    })
    const invocation = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: addr,
          functionName: 'revoke_delegate',
          args: [xdr.ScVal.scvBytes(Buffer.alloc(32, 0x11))],
        }),
      ),
      subInvocations: [],
    })

    const v1 = computeSorobanAuthPayload(ARRANGEMENT_V4_PQ.networkId, creds, invocation, false)
    const v2 = computeSorobanAuthPayload(ARRANGEMENT_V4_PQ.networkId, creds, invocation, true)
    expect(v1.length).toBe(32)
    expect(v2.length).toBe(32)
    expect(Buffer.from(v1).toString('hex')).not.toBe(Buffer.from(v2).toString('hex'))

    const expectedV2 = hash(
      Buffer.from(
        xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
          new xdr.HashIdPreimageSorobanAuthorizationWithAddress({
            networkId: Buffer.from(ARRANGEMENT_V4_PQ.networkId, 'hex'),
            address: addr,
            nonce: 7n,
            signatureExpirationLedger: 6450000,
            invocation,
          }),
        ).toXDR(),
      ),
    )
    expect(Buffer.from(v2).toString('hex')).toBe(Buffer.from(expectedV2).toString('hex'))
  })

  it('computes agentTermsDigest, computeV4SaOrderDigest, and encodes StandingItemV4 in ASCII key order', () => {
    const orderId = 'aa'.repeat(32)
    const source = 'bb'.repeat(32)
    const d1 = agentTermsDigest('my-campaign', orderId, source)
    const d2 = agentTermsDigest('cc'.repeat(32), orderId, source)
    expect(d1).toMatch(/^[a-f0-9]{64}$/)
    expect(d2).toMatch(/^[a-f0-9]{64}$/)
    expect(d1).not.toBe(d2)

    const saId = StrKey.encodeContract(Buffer.alloc(32, 0x12))
    const payee = Keypair.random().publicKey()
    const item = makeItem(payee)
    const sc = encodeStandingItemV4ScVal(item)
    const keys = (sc.value as xdr.ScMapEntry[]).map((e) => String(e.key.value))
    expect(keys).toEqual([...keys].sort())

    const od = computeV4SaOrderDigest(
      ARRANGEMENT_V4_SA.networkId,
      ARRANGEMENT_V4_SA.checkout,
      ARRANGEMENT_V4_SA.nativeSac,
      saId,
      orderId,
      [item],
    )
    expect(od).toMatch(/^[a-f0-9]{64}$/)
    const odG = computeV4SaOrderDigest(
      ARRANGEMENT_V4_SA.networkId,
      ARRANGEMENT_V4_SA.checkout,
      ARRANGEMENT_V4_SA.nativeSac,
      payee,
      orderId,
      [item],
    )
    expect(odG).not.toBe(od)
  })

  it('attaches smart-account auth for matching entries and skips non-matching ones', async () => {
    const saId = StrKey.encodeContract(Buffer.alloc(32, 0x44))
    const otherId = StrKey.encodeContract(Buffer.alloc(32, 0x55))
    const kp = Keypair.random()
    const inv = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(saId).toScAddress(),
          functionName: 'noop',
          args: [],
        }),
      ),
      subInvocations: [],
    })
    const tx = new TransactionBuilder(new Account(kp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: ARRANGEMENT_V4_SA.networkPassphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: saId,
          function: 'noop',
          args: [],
          auth: [
            new xdr.SorobanAuthorizationEntry({
              credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
              rootInvocation: inv,
            }),
            new xdr.SorobanAuthorizationEntry({
              credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
                new xdr.SorobanAddressCredentials({
                  address: new Address(otherId).toScAddress(),
                  nonce: 1n,
                  signatureExpirationLedger: 100,
                  signature: xdr.ScVal.scvVoid(),
                }),
              ),
              rootInvocation: inv,
            }),
            new xdr.SorobanAuthorizationEntry({
              credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
                new xdr.SorobanAddressCredentials({
                  address: new Address(saId).toScAddress(),
                  nonce: 2n,
                  signatureExpirationLedger: 100,
                  signature: xdr.ScVal.scvVoid(),
                }),
              ),
              rootInvocation: inv,
            }),
          ],
        }),
      )
      .setTimeout(60)
      .build()
    const signed = await attachSmartAccountAuth(tx, saId, ARRANGEMENT_V4_SA.networkId, 200, async () =>
      xdr.ScVal.scvBool(true),
    )
    expect(signed).toHaveLength(3)
    const creds2 = signed[2]!.credentials
    expect(creds2.type).toBe('sorobanCredentialsAddress')
    expect((creds2 as { address: xdr.SorobanAddressCredentials }).address.signature.value).toBe(true)

    const nonInvoke = new TransactionBuilder(new Account(kp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: ARRANGEMENT_V4_SA.networkPassphrase,
    })
      .addOperation(Operation.bumpSequence({ bumpTo: '2' }))
      .setTimeout(60)
      .build()
    expect(await attachSmartAccountAuth(nonInvoke, saId, ARRANGEMENT_V4_SA.networkId, 200, async () => xdr.ScVal.scvVoid())).toEqual([])
  })

  it('reads on-chain balance and allowlist status', async () => {
    const kp = Keypair.random()
    const saId = StrKey.encodeContract(Buffer.alloc(32, 0x33))
    const asset = ARRANGEMENT_V4_SA.nativeSac
    expect(await readOnChainBalance('bad', asset, ARRANGEMENT_V4_SA)).toBeNull()
    expect(await isContractAllowed('bad', ARRANGEMENT_V4_SA.checkout, ARRANGEMENT_V4_SA)).toBe(false)

    stubRpcBase(kp)
    const simSpy = vi.spyOn(rpc.Server.prototype, 'simulateTransaction')
    const okSim = (retval: xdr.ScVal) => ({
      result: { retval, auth: [] },
      transactionData: new xdr.SorobanTransactionData({
        ext: xdr.SorobanTransactionDataExt.v0(),
        resources: new xdr.SorobanResources({
          footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
          instructions: 1000,
          diskReadBytes: 100,
          writeBytes: 100,
        }),
        resourceFee: 1000n as never,
      }),
      minResourceFee: '1000',
      latestLedger: 6_450_000,
    })
    simSpy.mockResolvedValueOnce(okSim(nativeToScVal(50_000_000n, { type: 'i128' })) as never)
    expect(await readOnChainBalance(saId, asset, ARRANGEMENT_V4_SA)).toBe(50_000_000n)

    simSpy.mockResolvedValueOnce({ error: 'nope' } as never)
    expect(await readOnChainBalance(saId, asset, ARRANGEMENT_V4_SA)).toBeNull()

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvBool(true)) as never)
    expect(await isContractAllowed(saId, ARRANGEMENT_V4_SA.checkout, ARRANGEMENT_V4_SA)).toBe(true)

    simSpy.mockResolvedValueOnce({ error: 'nope' } as never)
    expect(await isContractAllowed(saId, ARRANGEMENT_V4_SA.checkout, ARRANGEMENT_V4_SA)).toBe(false)
  })

  it('verifies on-chain delegated checkout_v4 (single & multi-item) and rejects standalone transfers', async () => {
    const saId = StrKey.encodeContract(Buffer.alloc(32, 0x44))
    const asset = ARRANGEMENT_V4_SA.nativeSac
    const checkout = ARRANGEMENT_V4_SA.checkout
    const payee = Keypair.random().publicKey()
    const item = makeItem(payee)
    const txHash = 'ab'.repeat(32)

    expect((await verifyOnChainDelegatedSettlement('bad', { smartAccount: saId, asset, payee, amountUnits: '20000000' })).ok).toBe(false)

    const getTxSpy = vi.spyOn(rpc.Server.prototype, 'getTransaction')
    getTxSpy.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.FAILED } as never)
    expect((await verifyOnChainDelegatedSettlement(txHash, { smartAccount: saId, asset, payee, amountUnits: '20000000' })).ok).toBe(false)

    const kp = Keypair.random()
    const checkoutTx = new TransactionBuilder(new Account(kp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: ARRANGEMENT_V4_SA.networkPassphrase,
    })
      .addOperation(
        new Contract(checkout).call(
          'checkout_v4',
          new Address(saId).toScVal(),
          xdr.ScVal.scvBytes(Buffer.alloc(32, 1)),
          new Address(asset).toScVal(),
          nativeToScVal(0, { type: 'u32' }),
          xdr.ScVal.scvVec([encodeStandingItemV4ScVal(item)]),
          xdr.ScVal.scvVec([]),
          xdr.ScVal.scvVoid(),
          xdr.ScVal.scvVoid(),
        ),
      )
      .setTimeout(60)
      .build()

    // Mismatched orderDigest
    getTxSpy.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: xdr.ScVal.scvBytes(Buffer.alloc(32, 0xff)),
      envelopeXdr: checkoutTx.toEnvelope(),
    } as never)
    expect(
      (await verifyOnChainDelegatedSettlement(txHash, { smartAccount: saId, asset, payee, amountUnits: '20000000', checkout, orderDigest: '00'.repeat(32) })).ok,
    ).toBe(false)

    // Matching single-item checkout_v4
    getTxSpy.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: xdr.ScVal.scvBytes(Buffer.alloc(32, 0xaa)),
      envelopeXdr: checkoutTx.toEnvelope(),
    } as never)
    expect(
      await verifyOnChainDelegatedSettlement(txHash, {
        smartAccount: saId,
        asset,
        payee,
        amountUnits: '20000000',
        checkout,
        orderDigest: 'aa'.repeat(32),
      }),
    ).toEqual({ ok: true, kind: 'checkout_v4' })

    // Matching single-item list checkout_v4
    getTxSpy.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: xdr.ScVal.scvBytes(Buffer.alloc(32, 0xaa)),
      envelopeXdr: checkoutTx.toEnvelope(),
    } as never)
    expect(
      await verifyOnChainDelegatedSettlement(txHash, {
        smartAccount: saId,
        asset,
        payee,
        amountUnits: '20000000',
        checkout,
        orderDigest: 'aa'.repeat(32),
        items: [{ source: item.sourceHex, payee, price: '20000000' }],
      }),
    ).toEqual({ ok: true, kind: 'checkout_v4' })

    // Multi-stem checkout_v4 paying distinct musicians (mirrors 2.5 + 3.0 = 5.5 XLM)
    const payeeB = Keypair.random().publicKey()
    const multiItems: DelegatedCheckoutV4Item[] = [
      { ...makeItem(payee), slot: 0, sourceHex: '22'.repeat(32), minPrice: 25_000_000n, price: 25_000_000n },
      { ...makeItem(payeeB), slot: 1, sourceHex: '66'.repeat(32), minPrice: 30_000_000n, price: 30_000_000n },
    ]
    const multiExpectedItems = multiItems.map((i) => ({
      source: i.sourceHex,
      payee: i.payee,
      price: String(i.price),
    }))
    const multiCheckoutTx = new TransactionBuilder(new Account(kp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: ARRANGEMENT_V4_SA.networkPassphrase,
    })
      .addOperation(
        new Contract(checkout).call(
          'checkout_v4',
          new Address(saId).toScVal(),
          xdr.ScVal.scvBytes(Buffer.alloc(32, 2)),
          new Address(asset).toScVal(),
          nativeToScVal(0, { type: 'u32' }),
          xdr.ScVal.scvVec(multiItems.map(encodeStandingItemV4ScVal)),
          xdr.ScVal.scvVec([]),
          xdr.ScVal.scvVoid(),
          xdr.ScVal.scvVoid(),
        ),
      )
      .setTimeout(60)
      .build()
    const multiRes = {
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: xdr.ScVal.scvBytes(Buffer.alloc(32, 0xbb)),
      envelopeXdr: multiCheckoutTx.toEnvelope(),
    } as never

    // Exact multi-payee match succeeds
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      await verifyOnChainDelegatedSettlement(txHash, {
        smartAccount: saId,
        asset,
        payee,
        amountUnits: '55000000',
        checkout,
        orderDigest: 'bb'.repeat(32),
        items: multiExpectedItems,
      }),
    ).toEqual({ ok: true, kind: 'checkout_v4' })

    // Wrong payee on second item fails
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      (
        await verifyOnChainDelegatedSettlement(txHash, {
          smartAccount: saId,
          asset,
          payee,
          amountUnits: '55000000',
          checkout,
          orderDigest: 'bb'.repeat(32),
          items: [multiExpectedItems[0]!, { ...multiExpectedItems[1]!, payee }],
        })
      ).ok,
    ).toBe(false)

    // Mismatched top-level payee vs first item fails
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      (
        await verifyOnChainDelegatedSettlement(txHash, {
          smartAccount: saId,
          asset,
          payee: payeeB,
          amountUnits: '55000000',
          checkout,
          orderDigest: 'bb'.repeat(32),
          items: multiExpectedItems,
        })
      ).ok,
    ).toBe(false)

    // Swapped order fails
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      (
        await verifyOnChainDelegatedSettlement(txHash, {
          smartAccount: saId,
          asset,
          payee: payeeB,
          amountUnits: '55000000',
          checkout,
          orderDigest: 'bb'.repeat(32),
          items: [...multiExpectedItems].reverse(),
        })
      ).ok,
    ).toBe(false)

    // Same total sum with altered per-item prices fails
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      (
        await verifyOnChainDelegatedSettlement(txHash, {
          smartAccount: saId,
          asset,
          payee,
          amountUnits: '55000000',
          checkout,
          orderDigest: 'bb'.repeat(32),
          items: [
            { ...multiExpectedItems[0]!, price: '20000000' },
            { ...multiExpectedItems[1]!, price: '35000000' },
          ],
        })
      ).ok,
    ).toBe(false)

    // Empty expected.items with zero total fails
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      (
        await verifyOnChainDelegatedSettlement(txHash, {
          smartAccount: saId,
          asset,
          payee,
          amountUnits: '0',
          checkout,
          orderDigest: 'bb'.repeat(32),
          items: [],
        })
      ).ok,
    ).toBe(false)

    // Omitting expected.items on a multi-item tx fails
    getTxSpy.mockResolvedValueOnce(multiRes)
    expect(
      (
        await verifyOnChainDelegatedSettlement(txHash, {
          smartAccount: saId,
          asset,
          payee,
          amountUnits: '55000000',
          checkout,
          orderDigest: 'bb'.repeat(32),
        })
      ).ok,
    ).toBe(false)

    // Matching SAC transfer
    const transferTx = new TransactionBuilder(new Account(kp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: ARRANGEMENT_V4_SA.networkPassphrase,
    })
      .addOperation(
        new Contract(asset).call(
          'transfer',
          new Address(saId).toScVal(),
          new Address(payee).toScVal(),
          nativeToScVal(5_000_000n, { type: 'i128' }),
        ),
      )
      .setTimeout(60)
      .build()
    getTxSpy.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      returnValue: xdr.ScVal.scvVoid(),
      envelopeXdr: transferTx.toEnvelope(),
    } as never)
    expect(
      await verifyOnChainDelegatedSettlement(txHash, { smartAccount: saId, asset, payee, amountUnits: '5000000' }),
    ).toMatchObject({ ok: false })
  })

  it('submits deploy, fund, add/revoke delegate and delegated checkout_v4', async () => {
    const walletKp = Keypair.random()
    const wallet = makeWallet(walletKp)
    const saId = StrKey.encodeContract(Buffer.alloc(32, 0x66))
    const payee = Keypair.random().publicKey()
    const delHex = '11'.repeat(32)
    stubRpcBase(walletKp)

    let executableHash = SMART_ACCOUNT_WASM_HASH
    vi.spyOn(rpc.Server.prototype, 'getLedgerEntries').mockImplementation(async (key) => ({
      entries: [{ key, val: { type: 'contractData', value: { val: {
        type: 'scvContractInstance', value: {
          executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(executableHash, 'hex')),
        },
      } } } }],
    }) as never)
    let delegateActive = true
    vi.spyOn(rpc.Server.prototype, 'simulateTransaction').mockImplementation(async (tx) => {
      const built = tx as ReturnType<TransactionBuilder['build']>
      const op = built.operations[0]
      if (op?.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract') {
        const name = String(op.func.invokeContract.functionName)
        if (name === 'is_contract_allowed') return makeSimSuccess(built, saId, xdr.ScVal.scvBool(true)) as never
        if (name === 'balance') return makeSimSuccess(built, saId, nativeToScVal(100_000_000n, { type: 'i128' })) as never
        if (name === 'get_budget') {
          return makeSimSuccess(
            built,
            saId,
            smartAccountWallet.encodeBudgetPolicyScVal({
              cap: 100_000_000n,
              spent: 0n,
              maxPerOrder: 50_000_000n,
            }),
          ) as never
        }
        if (name === 'get_delegate') {
          return makeSimSuccess(
            built,
            saId,
            smartAccountWallet.encodeDelegateGrantScVal({
              active: delegateActive,
              role: 'supervisor_agent',
              maxPerOrder: 50_000_000n,
              spent: 0n,
              cap: 100_000_000n,
              expiresAtSec: BigInt(Math.floor(Date.now() / 1000) + 3600),
              requiredRightsMask: 1,
              nonce: 0n,
              humanApprovalRequiredForPrivate: true,
            }),
          ) as never
        }
      }
      return makeSimSuccess(built, saId) as never
    })
    vi.spyOn(smartAccountWallet, 'assertCampaignPasskey').mockResolvedValue({
      authenticatorData: new Uint8Array(37).fill(1),
      challengeNonce: new Uint8Array(32).fill(2),
      clientDataJson: Buffer.from('{"type":"webauthn.get"}'),
      signature: new Uint8Array(64).fill(3),
    })
    vi.spyOn(delegateKeystore, 'signWithDelegateKey').mockResolvedValue(new Uint8Array(64).fill(4))

    vi.stubGlobal('window', { location: new URL('https://studio.test:8443') })
    const deployed = await submitDeploySmartAccount(
      wallet,
      {
        rootPubkeyHex: '04' + 'ab'.repeat(64),
        credentialId: 'cred-1',
        campaignIdHex: 'aa'.repeat(32),
        expiresAtSec: BigInt(Math.floor(Date.now() / 1000) + 86_400),
        assetContractId: ARRANGEMENT_V4_SA.nativeSac,
        budgetCap: 100_000_000n,
        maxPerOrder: 50_000_000n,
        allowedContracts: [ARRANGEMENT_V4_SA.checkout],
      },
      ARRANGEMENT_V4_SA,
    )
    expect(StrKey.isValidContract(deployed.contractId)).toBe(true)

    const funded = await submitFundSmartAccount(
      wallet,
      {
        smartAccountId: saId,
        assetContractId: ARRANGEMENT_V4_SA.nativeSac,
        amountUnits: 10_000_000n,
      },
      ARRANGEMENT_V4_SA,
    )
    expect(funded.ledger).toBe(6_450_005)

    const added = await submitAddDelegate(
      wallet,
      {
        smartAccountId: saId,
        credentialId: 'cred-1',
        delegatePubkey: delHex,
        role: 'supervisor_agent',
        maxPerOrder: 50_000_000n,
        budgetCap: 100_000_000n,
        expiresAtSec: BigInt(Math.floor(Date.now() / 1000) + 3600),
        requiredRightsMask: 1,
        humanApprovalRequiredForPrivate: true,
      },
      ARRANGEMENT_V4_SA,
    )
    expect(added.txHash).toHaveLength(64)

    const checked = await submitDelegatedCheckoutV4(
      wallet,
      {
        smartAccountId: saId,
        delegatePubkeyHex: delHex,
        assetContractId: ARRANGEMENT_V4_SA.nativeSac,
        orderIdHex: 'cc'.repeat(32),
        items: [makeItem(payee)],
      },
      ARRANGEMENT_V4_SA,
    )
    expect(checked.orderDigest).toMatch(/^[a-f0-9]{64}$/)

    delegateActive = false
    const revoked = await submitRevokeDelegate(
      wallet,
      { smartAccountId: saId, credentialId: 'cred-1', delegatePubkey: delHex },
      ARRANGEMENT_V4_SA,
    )
    expect(revoked.txHash).toHaveLength(64)

    executableHash = '00'.repeat(32)
    await expect(submitFundSmartAccount(wallet, {
      smartAccountId: saId, assetContractId: ARRANGEMENT_V4_SA.nativeSac, amountUnits: 1n,
    }, ARRANGEMENT_V4_SA)).rejects.toThrow(/Unrecognized smart account code/)

    // Validation error branches
    await expect(
      submitFundSmartAccount(wallet, { smartAccountId: 'bad', assetContractId: ARRANGEMENT_V4_SA.nativeSac, amountUnits: 1n }, ARRANGEMENT_V4_SA),
    ).rejects.toThrow()
    await expect(
      submitFundSmartAccount(wallet, { smartAccountId: saId, assetContractId: ARRANGEMENT_V4_SA.nativeSac, amountUnits: 0n }, ARRANGEMENT_V4_SA),
    ).rejects.toThrow()
    await expect(
      submitAddDelegate(
        wallet,
        {
          smartAccountId: saId,
          credentialId: 'cred-1',
          delegatePubkey: 'bad',
          role: 'supervisor_agent',
          maxPerOrder: 10n,
          budgetCap: 20n,
          expiresAtSec: 1n,
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
        },
        ARRANGEMENT_V4_SA,
      ),
    ).rejects.toThrow()
    await expect(
      submitDelegatedCheckoutV4(
        wallet,
        { smartAccountId: saId, delegatePubkeyHex: delHex, assetContractId: ARRANGEMENT_V4_SA.nativeSac, orderIdHex: 'cc'.repeat(32), items: [] },
        ARRANGEMENT_V4_SA,
      ),
    ).rejects.toThrow()
    await expect(
      submitRevokeDelegate(wallet, { smartAccountId: 'bad', credentialId: 'cred-1', delegatePubkey: delHex }, ARRANGEMENT_V4_SA),
    ).rejects.toThrow()

    // verifyOnChainDelegatedSettlement mismatched asset/payee/amount/missing envelope
    const getTxSpy = vi.spyOn(rpc.Server.prototype, 'getTransaction')
    const transferTx = new TransactionBuilder(new Account(walletKp.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: ARRANGEMENT_V4_SA.networkPassphrase,
    })
      .addOperation(
        new Contract(ARRANGEMENT_V4_SA.nativeSac).call(
          'transfer',
          new Address(saId).toScVal(),
          new Address(payee).toScVal(),
          nativeToScVal(5_000_000n, { type: 'i128' }),
        ),
      )
      .setTimeout(60)
      .build()
    getTxSpy.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.SUCCESS, envelopeXdr: { type: 'other' } } as never)
    expect((await verifyOnChainDelegatedSettlement('ab'.repeat(32), { smartAccount: saId, asset: ARRANGEMENT_V4_SA.nativeSac, payee, amountUnits: '5000000' })).ok).toBe(false)
    getTxSpy.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.SUCCESS, envelopeXdr: transferTx.toEnvelope() } as never)
    expect((await verifyOnChainDelegatedSettlement('ab'.repeat(32), { smartAccount: saId, asset: ARRANGEMENT_V4_SA.nativeSac, payee: Keypair.random().publicKey(), amountUnits: '5000000' })).ok).toBe(false)
    getTxSpy.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.SUCCESS, envelopeXdr: transferTx.toEnvelope() } as never)
    expect((await verifyOnChainDelegatedSettlement('ab'.repeat(32), { smartAccount: saId, asset: ARRANGEMENT_V4_SA.nativeSac, payee, amountUnits: '9999999' })).ok).toBe(false)
    getTxSpy.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.SUCCESS, envelopeXdr: transferTx.toEnvelope() } as never)
    expect((await verifyOnChainDelegatedSettlement('ab'.repeat(32), { smartAccount: StrKey.encodeContract(Buffer.alloc(32, 0x99)), asset: ARRANGEMENT_V4_SA.nativeSac, payee, amountUnits: '5000000' })).ok).toBe(false)
  })
})
