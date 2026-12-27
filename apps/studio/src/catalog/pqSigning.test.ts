// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initSync, pqKeyFromSeed } from '@stemproof/generated/stemproof.js'
import { ARRANGEMENT_V4_PQ, CATALOG } from '../../../../packages/stellar/src/deployment'
import {
  PQ_CTX_EDITION,
  PQ_CTX_PRIVATE_GRANT,
  bytesToHex,
  formatWalletPqBindText,
  hexToBytes,
  wrapPqSeed,
} from '../../../../packages/stellar/src/pqKeys'
import { db } from '../orders/db'
import {
  bytesToBase64,
  expectedBindMessage,
  listPqKeys,
  pqBindDigestHex,
  signBoundEvidence,
  signWithActivePqKey,
} from './pqSigning'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

const OWNER = 'GAAIUTEIKAZCGII5HL64DBNGLANEQMOX7WZWNBBGARGBW57WXR4WJOIN'

describe('pqSigning', () => {
  beforeEach(async () => {
    await db.pqKeys.clear()
  })

  it('lists keys, derives bind digests, encodes base64, and signs bound evidence', async () => {
    const seed = new Uint8Array(32).fill(7)
    const info = JSON.parse(pqKeyFromSeed(seed)) as { keyId: string; publicKey: string }
    const keyId = info.keyId
    const publicKey = hexToBytes(info.publicKey)
    const wrapped = await wrapPqSeed(seed, 'pass-123')
    const record: import('../../../../packages/stellar/src/pqKeys').PqKeyRecord = {
      keyId,
      owner: OWNER,
      networkId: CATALOG.networkId,
      deploymentEpoch: CATALOG.epoch,
      algorithm: 'ML-DSA-44',
      publicKey,
      ...wrapped,
      walletBindingSig: 'cc'.repeat(64),
      popSig: '00'.repeat(2420),
      registeredOnChain: true,
      createdAt: new Date().toISOString(),
    }
    await db.pqKeys.put(record)

    const listed = await listPqKeys(OWNER)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.keyId).toBe(keyId)
    expect(expectedBindMessage(OWNER, keyId).length).toBeGreaterThan(0)
    expect(bytesToBase64(new Uint8Array([1, 2, 3]))).toBe('AQID')

    const signMessage = vi.fn(async () => 'bb'.repeat(64))
    const wallet = { account: OWNER, signMessage } as unknown as import('@stemproof/stellar').PayoutWallet
    const unlock = vi.fn(async () => 'pass-123')
    const digest = 'aa'.repeat(32)

    const result = await signBoundEvidence(
      wallet,
      record,
      digest,
      PQ_CTX_EDITION,
      CATALOG.checkout,
      unlock,
    )
    expect(unlock).toHaveBeenCalledWith('this edition')
    const expectedBind = await pqBindDigestHex(OWNER, keyId, record.networkId, CATALOG.checkout)
    expect(signMessage).toHaveBeenCalledWith(formatWalletPqBindText(expectedBind))
    expect(result.publicKey).toBe(bytesToHex(publicKey))
    expect(result.walletPqBindingSig).toBe('bb'.repeat(64))
    expect(result.pqSig.length).toBeGreaterThan(0)

    const wrongWallet = { account: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', signMessage } as unknown as import('@stemproof/stellar').PayoutWallet
    await expect(
      signBoundEvidence(wrongWallet, record, digest, PQ_CTX_PRIVATE_GRANT, CATALOG.checkout, unlock),
    ).rejects.toThrow('Wallet or signing key changed.')
    expect(unlock).toHaveBeenLastCalledWith('the private license')

    await db.pqKeys.put({ ...record, deploymentEpoch: ARRANGEMENT_V4_PQ.epoch })
    await expect(
      signWithActivePqKey(OWNER, hexToBytes(digest), PQ_CTX_EDITION, 'pass-123'),
    ).rejects.toThrow(/another deployment/)
  })
})
