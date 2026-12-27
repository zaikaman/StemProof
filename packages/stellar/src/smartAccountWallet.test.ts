import { Buffer } from 'buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Keypair, StrKey, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { ARRANGEMENT_V4_PQ } from './deployment.ts'
import * as networkMod from './network.ts'
import {
  SMART_ACCOUNT_ERROR_MESSAGES,
  assertCampaignPasskey,
  base64UrlDecode,
  base64UrlEncode,
  createDelegateWallet,
  delegatePubkeyToGAddress,
  derSignatureToLowSRaw,
  describeSmartAccountError,
  encodeBudgetPolicyScVal,
  encodeDelegateAccountSignature,
  encodeDelegateGrantScVal,
  encodePasskeyAccountSignature,
  normalizeDelegatePubkeyHex,
  readOnChainBudget,
  readOnChainCampaignInfo,
  readOnChainDelegate,
  registerCampaignPasskey,
  spkiToSec1Uncompressed,
} from './smartAccountWallet.ts'

const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n

function buildDer(rBytes: Uint8Array, sBytes: Uint8Array, longLen = false): Uint8Array {
  const body = new Uint8Array(2 + rBytes.length + 2 + sBytes.length)
  body[0] = 0x02
  body[1] = rBytes.length
  body.set(rBytes, 2)
  const sOff = 2 + rBytes.length
  body[sOff] = 0x02
  body[sOff + 1] = sBytes.length
  body.set(sBytes, sOff + 2)
  if (longLen) {
    const out = new Uint8Array(3 + body.length)
    out[0] = 0x30
    out[1] = 0x81
    out[2] = body.length
    out.set(body, 3)
    return out
  }
  const out = new Uint8Array(2 + body.length)
  out[0] = 0x30
  out[1] = body.length
  out.set(body, 2)
  return out
}

describe('smartAccountWallet helpers and codecs', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('describes numeric and contract error strings', () => {
    expect(describeSmartAccountError(11)).toBe(SMART_ACCOUNT_ERROR_MESSAGES[11])
    expect(describeSmartAccountError(999)).toContain('999')
    expect(describeSmartAccountError('HostError: Error(Contract, #12)')).toBe(SMART_ACCOUNT_ERROR_MESSAGES[12])
    expect(describeSmartAccountError('HostError: Error(Contract, #999)')).toContain('#999')
    expect(describeSmartAccountError('network timeout')).toBe('network timeout')
  })

  it('round-trips base64url strings of every padding length', () => {
    for (const len of [0, 1, 2, 3, 4, 32]) {
      const bytes = new Uint8Array(len).map((_, i) => (i * 37 + 13) & 0xff)
      const encoded = base64UrlEncode(bytes)
      expect(encoded).not.toMatch(/[+/=]/)
      expect(Array.from(base64UrlDecode(encoded))).toEqual(Array.from(bytes))
    }
  })

  it('normalizes DER ECDSA signatures to low-S raw 64 bytes and rejects malformed inputs', () => {
    const r = new Uint8Array(32).fill(0x11)
    const highS = P256_ORDER - 5n
    const highSBytes = new Uint8Array(Buffer.from(highS.toString(16).padStart(64, '0'), 'hex'))
    const paddedR = new Uint8Array(33)
    paddedR.set(r, 1)

    const raw = derSignatureToLowSRaw(buildDer(paddedR, highSBytes))
    expect(raw.length).toBe(64)
    expect(Buffer.from(raw.slice(0, 32)).toString('hex')).toBe('11'.repeat(32))
    expect(Buffer.from(raw.slice(32)).toString('hex')).toBe('00'.repeat(31) + '05')

    const longRaw = derSignatureToLowSRaw(buildDer(r, new Uint8Array([0x05]), true))
    expect(longRaw.length).toBe(64)
    expect(longRaw[63]).toBe(0x05)

    expect(() => derSignatureToLowSRaw(new Uint8Array([0x31, 0x00]))).toThrow(/SEQUENCE/)
    expect(() => derSignatureToLowSRaw(new Uint8Array([0x30, 0x02, 0x03, 0x00]))).toThrow(/Invalid DER/)
    expect(() => derSignatureToLowSRaw(new Uint8Array([0x30, 0x04, 0x02, 0x10]))).toThrow(/Truncated/)
    expect(() => derSignatureToLowSRaw(buildDer(new Uint8Array(33).fill(1), new Uint8Array([1])))).toThrow(/exceeds 32/)
  })

  it('extracts uncompressed SEC1 keys from raw and SPKI buffers', () => {
    const sec1 = new Uint8Array(65).fill(0x22)
    sec1[0] = 0x04
    expect(Array.from(spkiToSec1Uncompressed(sec1))).toEqual(Array.from(sec1))

    const spki = new Uint8Array(26 + 65)
    spki.set(sec1, 26)
    expect(Array.from(spkiToSec1Uncompressed(spki))).toEqual(Array.from(sec1))

    expect(() => spkiToSec1Uncompressed(new Uint8Array(32))).toThrow(/secp256r1/)
    expect(() => spkiToSec1Uncompressed(new Uint8Array(70).fill(0x02))).toThrow(/secp256r1/)
  })

  it('normalizes delegate hex/G-address and encodes sorted ScVals', () => {
    const kp = Keypair.random()
    const gAddr = kp.publicKey()
    const hex = Buffer.from(StrKey.decodeEd25519PublicKey(gAddr)).toString('hex')
    expect(normalizeDelegatePubkeyHex(gAddr)).toBe(hex)
    expect(normalizeDelegatePubkeyHex(hex.toUpperCase())).toBe(hex)
    expect(delegatePubkeyToGAddress(hex)).toBe(gAddr)
    expect(() => normalizeDelegatePubkeyHex('bad-key')).toThrow(/Ed25519/)

    const grantVal = encodeDelegateGrantScVal({
      active: true,
      role: 'supervisor_agent',
      maxPerOrder: 100n,
      spent: 10n,
      cap: 500n,
      expiresAtSec: 1_800_000_000n,
      requiredRightsMask: 3,
      nonce: 2n,
      humanApprovalRequiredForPrivate: true,
    })
    const grantKeys = (grantVal.value as xdr.ScMapEntry[]).map((e) => String(e.key.value))
    expect(grantKeys).toEqual([...grantKeys].sort())

    const editorVal = encodeDelegateGrantScVal({
      active: false,
      role: 'editor',
      maxPerOrder: 50n,
      spent: 0n,
      cap: 100n,
      expiresAtSec: 1_800_000_000n,
      requiredRightsMask: 1,
      nonce: 0n,
      humanApprovalRequiredForPrivate: false,
    })
    expect((scValToNative(editorVal) as { role: number }).role).toBe(0)

    const budgetVal = encodeBudgetPolicyScVal({ cap: 1000n, spent: 250n, maxPerOrder: 300n })
    expect((budgetVal.value as xdr.ScMapEntry[]).map((e) => String(e.key.value))).toEqual(['cap', 'max_per_order', 'spent'])

    const delSig = encodeDelegateAccountSignature({
      delegatePubkeyHex: hex,
      signature: new Uint8Array(64).fill(0xaa),
      nonce: 9n,
    })
    expect(String((delSig.value as xdr.ScVal[])[0]!.value)).toBe('Delegate')

    const pkSig = encodePasskeyAccountSignature({
      authenticatorData: new Uint8Array(37).fill(1),
      challengeNonce: new Uint8Array(32).fill(2),
      clientDataJson: Buffer.from('{}'),
      signature: new Uint8Array(64).fill(3),
    })
    expect(String((pkSig.value as xdr.ScVal[])[0]!.value)).toBe('Passkey')
  })

  it('registers and asserts campaign passkeys via WebAuthn', async () => {
    vi.stubGlobal('navigator', {})
    await expect(registerCampaignPasskey({ campaignId: 'abcd1234', campaignLabel: 'Camp' })).rejects.toThrow(/not available/)
    await expect(assertCampaignPasskey({ credentialId: 'AA', payloadHash: new Uint8Array(32) })).rejects.toThrow(/not available/)

    const sec1 = new Uint8Array(65).fill(0x09)
    sec1[0] = 0x04
    const spki = new Uint8Array(26 + 65)
    spki.set(sec1, 26)
    const rawId = new Uint8Array([1, 2, 3, 4])
    const der = buildDer(new Uint8Array(32).fill(0x12), new Uint8Array(32).fill(0x05))

    const createMock = vi.fn().mockResolvedValueOnce({
      type: 'public-key',
      rawId: rawId.buffer,
      response: { getPublicKey: () => spki.buffer },
    })
    const getMock = vi.fn().mockResolvedValueOnce({
      type: 'public-key',
      response: {
        authenticatorData: new Uint8Array(37).fill(0x01).buffer,
        clientDataJSON: Buffer.from('{"type":"webauthn.get"}').buffer,
        signature: der.buffer,
      },
    })
    vi.stubGlobal('navigator', { credentials: { create: createMock, get: getMock } })

    const reg = await registerCampaignPasskey({ campaignId: 'abcd1234', campaignLabel: 'Launch', rpId: 'example.com' })
    expect(reg.credentialId).toBe(base64UrlEncode(rawId))
    expect(reg.rootPubkeyHex).toHaveLength(130)

    const assertion = await assertCampaignPasskey({
      credentialId: reg.credentialId,
      payloadHash: new Uint8Array(32).fill(0x44),
      rpId: 'example.com',
    })
    expect(assertion.signature.length).toBe(64)
    expect(assertion.challengeNonce.length).toBe(32)

    await expect(assertCampaignPasskey({ credentialId: reg.credentialId, payloadHash: new Uint8Array(10) })).rejects.toThrow(/32 bytes/)

    createMock.mockResolvedValueOnce(null)
    await expect(registerCampaignPasskey({ campaignId: 'abcd', campaignLabel: '' })).rejects.toThrow(/cancelled/)

    createMock.mockResolvedValueOnce({ type: 'public-key', rawId: rawId.buffer, response: {} })
    await expect(registerCampaignPasskey({ campaignId: 'abcd', campaignLabel: 'x' })).rejects.toThrow(/ES256/)

    getMock.mockResolvedValueOnce(null)
    await expect(assertCampaignPasskey({ credentialId: reg.credentialId, payloadHash: new Uint8Array(32) })).rejects.toThrow(/cancelled/)
  })

  it('reads on-chain budgets and delegates via Soroban RPC', async () => {
    const sa = StrKey.encodeContract(Buffer.alloc(32, 0x33))
    const asset = StrKey.encodeContract(Buffer.alloc(32, 0x44))
    const delHex = 'ab'.repeat(32)

    expect(await readOnChainBudget('invalid', asset, ARRANGEMENT_V4_PQ)).toBeNull()
    expect(await readOnChainDelegate('invalid', delHex, ARRANGEMENT_V4_PQ)).toBeNull()

    const headSpy = vi.spyOn(networkMod, 'verifiedNetworkHead').mockResolvedValue({
      sequence: 6_450_000,
      closeTime: 1_800_000_000,
      protocolVersion: 30,
    } as never)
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

    simSpy.mockResolvedValueOnce(okSim(encodeBudgetPolicyScVal({ cap: 500n, spent: 120n, maxPerOrder: 200n })) as never)
    const budget = await readOnChainBudget(sa, asset, ARRANGEMENT_V4_PQ)
    expect(budget).toEqual({ cap: 500n, spent: 120n, maxPerOrder: 200n })

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvVoid()) as never)
    expect(await readOnChainBudget(sa, asset, ARRANGEMENT_V4_PQ)).toBeNull()

    simSpy.mockResolvedValueOnce({ error: 'boom' } as never)
    await expect(readOnChainBudget(sa, asset, ARRANGEMENT_V4_PQ)).rejects.toThrow(/budget/)

    simSpy.mockResolvedValueOnce(
      okSim(
        encodeDelegateGrantScVal({
          active: true,
          role: 'supervisor_agent',
          maxPerOrder: 50n,
          spent: 5n,
          cap: 150n,
          expiresAtSec: 1_900_000_000n,
          requiredRightsMask: 3,
          nonce: 4n,
          humanApprovalRequiredForPrivate: true,
        }),
      ) as never,
    )
    const del = await readOnChainDelegate(sa, delHex, ARRANGEMENT_V4_PQ)
    expect(del).toMatchObject({
      active: true,
      role: 'supervisor_agent',
      cap: 150n,
      spent: 5n,
      nonce: 4n,
    })

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvVoid()) as never)
    expect(await readOnChainDelegate(sa, delHex, ARRANGEMENT_V4_PQ)).toBeNull()

    simSpy.mockResolvedValueOnce({ error: 'boom' } as never)
    await expect(readOnChainDelegate(sa, delHex, ARRANGEMENT_V4_PQ)).rejects.toThrow(/delegate/)

    expect(await readOnChainCampaignInfo('invalid', ARRANGEMENT_V4_PQ)).toBeNull()
    const rootBytes = Buffer.alloc(65, 0xaa)
    rootBytes[0] = 0x04
    const credBytes = Buffer.from([1, 2, 3, 4, 5])
    const campaignBytes = Buffer.alloc(32, 0xcc)
    simSpy.mockResolvedValueOnce(
      okSim(
        xdr.ScVal.scvMap([
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('campaign_id'), val: xdr.ScVal.scvBytes(campaignBytes) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('credential_id'), val: xdr.ScVal.scvBytes(credBytes) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('expires_at'), val: nativeToScVal(1_900_000_000n, { type: 'u64' }) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('root_passkey'), val: xdr.ScVal.scvBytes(rootBytes) }),
        ]),
      ) as never,
    )
    expect(await readOnChainCampaignInfo(sa, ARRANGEMENT_V4_PQ)).toEqual({
      rootPubkeyHex: rootBytes.toString('hex'),
      credentialId: base64UrlEncode(credBytes),
      campaignId: campaignBytes.toString('hex'),
      expiresAt: 1_900_000_000n,
    })

    simSpy.mockResolvedValueOnce(okSim(xdr.ScVal.scvVoid()) as never)
    expect(await readOnChainCampaignInfo(sa, ARRANGEMENT_V4_PQ)).toBeNull()

    simSpy.mockResolvedValueOnce(
      okSim(
        xdr.ScVal.scvMap([
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('campaign_id'), val: xdr.ScVal.scvBytes(Buffer.alloc(16, 1)) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('credential_id'), val: xdr.ScVal.scvBytes(credBytes) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('expires_at'), val: nativeToScVal(1_900_000_000n, { type: 'u64' }) }),
          new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('root_passkey'), val: xdr.ScVal.scvBytes(rootBytes) }),
        ]),
      ) as never,
    )
    await expect(readOnChainCampaignInfo(sa, ARRANGEMENT_V4_PQ)).rejects.toThrow(/malformed/)

    simSpy.mockResolvedValueOnce({ error: 'boom' } as never)
    await expect(readOnChainCampaignInfo(sa, ARRANGEMENT_V4_PQ)).rejects.toThrow(/campaign info/)

    expect(headSpy).toHaveBeenCalled()
    void nativeToScVal
  })

  it('creates a delegate wallet adapter enforcing active/expiry/network checks', async () => {
    const kp = Keypair.random()
    const sa = StrKey.encodeContract(Buffer.alloc(32, 0x55))
    expect(() =>
      createDelegateWallet({
        smartAccountContractId: 'bad',
        delegateKeypair: kp,
        delegateRecord: {
          id: 'd1',
          active: true,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          maxPerOrder: '100',
          budgetCap: '200',
          spent: '50',
          nonce: 1,
        },
        networkPassphrase: ARRANGEMENT_V4_PQ.networkPassphrase,
      }),
    ).toThrow()

    const wallet = createDelegateWallet({
      smartAccountContractId: sa,
      delegateKeypair: kp,
      delegateRecord: {
        id: 'd1',
        active: true,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        maxPerOrder: '100',
        budgetCap: '200',
        spent: '50',
        nonce: 1,
      },
      networkPassphrase: ARRANGEMENT_V4_PQ.networkPassphrase,
    })
    expect(await wallet.balance!()).toBe('150')
    expect(await wallet.funded!()).toBe(true)
    expect(await wallet.signApproval!('manage listing', 'ab'.repeat(32))).toMatch(/^[a-f0-9]+$/)
    await expect(wallet.signApproval!('manage listing', 'bad')).rejects.toThrow()
    await expect(wallet.signContractTx!('AAAA', 'wrong')).rejects.toThrow()
    await wallet.disconnect()

    const revoked = createDelegateWallet({
      smartAccountContractId: sa,
      delegateKeypair: kp,
      delegateRecord: {
        id: 'd2',
        active: false,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        maxPerOrder: '100',
        budgetCap: '50',
        spent: '100',
        nonce: 1,
      },
      networkPassphrase: ARRANGEMENT_V4_PQ.networkPassphrase,
      balanceLoader: async () => '999',
    })
    expect(await revoked.balance!()).toBe('999')
    expect(await revoked.funded!()).toBe(false)
    await expect(revoked.signContractTx!('AAAA', ARRANGEMENT_V4_PQ.networkPassphrase)).rejects.toThrow(/revoked/)

    const expired = createDelegateWallet({
      smartAccountContractId: sa,
      delegateKeypair: kp,
      delegateRecord: {
        id: 'd3',
        active: true,
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        maxPerOrder: '100',
        budgetCap: '100',
        spent: '0',
        nonce: 1,
      },
      networkPassphrase: ARRANGEMENT_V4_PQ.networkPassphrase,
    })
    await expect(expired.signContractTx!('AAAA', ARRANGEMENT_V4_PQ.networkPassphrase)).rejects.toThrow(/expired/)
  })
})
