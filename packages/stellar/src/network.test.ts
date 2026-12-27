import { Buffer } from 'buffer'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { Address, Keypair, hash, nativeToScVal, Networks, SorobanDataBuilder, xdr } from '@stellar/stellar-sdk'
import proof from '../../../fixtures/receipts/a/proof.json'
import { TESTNET } from './deployment.ts'
import { NETWORKS } from './identity.ts'
import { checkNetwork, checkLedger, contractKeys, readArchivedEntries, verifiedDeployment } from './network.ts'

// Exercise code hashing without requiring a compiled contract on disk.
vi.mock('./deployment.ts', async original => {
  const { TESTNET, HISTORICAL_COMPLIANCE, ZK_CONFIDENTIAL_ASSET } = await original<typeof import('./deployment.ts')>()
  const { Buffer } = await import('buffer')
  const { hash } = await import('@stellar/stellar-sdk')
  const digest = Buffer.from(hash(Buffer.from('code'))).toString('hex')
  const COMPLIANCE_VK_HASH = Buffer.from(hash(Buffer.alloc(1088, 1))).toString('hex')
  const record = Object.freeze({ ...TESTNET, deploymentWasmHash: digest })
  const unified = Object.freeze({ ...record, confidential: true, multiAsset: true })
  const legacy = Object.freeze({ ...HISTORICAL_COMPLIANCE, firstLedger: TESTNET.firstLedger, deploymentWasmHash: digest })
  return { TESTNET: record, DEPLOYMENTS: [record, unified, legacy], HISTORICAL_COMPLIANCE: legacy, ZK_CONFIDENTIAL_ASSET, COMPLIANCE_VK_HASH }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function fixture() {
  const { header, hash: id } = xdr.LedgerHeaderHistoryEntry.fromXDR(proof.ledger, 'base64')
  const sequence = header.ledgerSeq
  const closeTime = String(header.scpValue.closeTime)
  vi.useFakeTimers()
  vi.setSystemTime(Number(closeTime) * 1000)
  const head = { id: Buffer.from(id.value).toString('hex'), sequence, closeTime, protocolVersion: '30', headerXdr: header }
  const health = { status: 'healthy', oldestLedger: sequence - 99, latestLedger: sequence, ledgerRetentionWindow: 100 }
  const parent = { sequence: sequence - 1, hash: Buffer.from(header.previousLedgerHash.value).toString('hex') }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(parent)))
  const network = { passphrase: String(Networks.TESTNET), protocolVersion: '30' }
  const native = { key: xdr.ScVal.scvVec([nativeToScVal('Native', { type: 'symbol' })]), val: new Address(TESTNET.nativeSac).toScVal() }
  const executable = xdr.ContractExecutable.contractExecutableWasm(Buffer.from(TESTNET.deploymentWasmHash, 'hex'))
  const code = { hash: { value: hash(Buffer.from('code')) }, code: Buffer.from('code') }
  const { instanceKey, codeKey } = contractKeys(TESTNET)
  const instanceEntry = {
    key: instanceKey,
    liveUntilLedgerSeq: sequence + 10 as number | undefined,
    lastModifiedLedgerSeq: TESTNET.firstLedger as number | undefined,
    val: {
      type: 'contractData',
      value: {
        contract: new Address(TESTNET.checkout).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
        val: { type: 'scvContractInstance', value: { executable, storage: [native] } },
      },
    },
  }
  const codeEntry = {
    key: codeKey,
    liveUntilLedgerSeq: sequence + 10 as number | undefined,
    lastModifiedLedgerSeq: TESTNET.firstLedger - 4 as number | undefined,
    val: { type: 'contractCode', value: code },
  }
  let entries: unknown[] = [instanceEntry, codeEntry]
  const server = {
    getNetwork: async () => network,
    getLatestLedger: async () => head,
    getHealth: async () => health,
    getLedgerEntries: async () => ({ latestLedger: sequence, entries }),
  } as unknown as Parameters<typeof checkNetwork>[0]
  return {
    sequence, closeTime, head, health, parent, network, native, code,
    instanceEntry, codeEntry, instanceKey, codeKey, server,
    setEntries: (next: unknown[]) => { entries = next },
  }
}

test('a recorded header, independent checkpoint, health and both live contract entries must agree', async () => {
  const f = fixture()
  const run = () => checkNetwork(f.server, TESTNET)
  await expect(run()).resolves.toBe(f.sequence)
  for (const changes of [{ id: 'wrong' }, { sequence: f.sequence + 1 }, { closeTime: String(Number(f.closeTime) + 1) }, { protocolVersion: '31' }])
    expect(() => checkLedger(TESTNET, { ...f.head, ...changes } as Parameters<typeof checkLedger>[1])).toThrow()
  for (const entry of [f.instanceEntry, f.codeEntry]) {
    const saved = entry.liveUntilLedgerSeq
    entry.liveUntilLedgerSeq = f.sequence
    await expect(run()).rejects.toThrow()
    entry.liveUntilLedgerSeq = saved
  }
  for (const [object, key, bad] of [
    [f.network, 'passphrase', Networks.PUBLIC], [f.network, 'protocolVersion', '31'],
    [f.health, 'oldestLedger', f.sequence + 1], [f.health, 'status', 'unhealthy'], [f.parent, 'hash', 'wrong'],
    [f.code, 'code', Buffer.from('other')], [f.native, 'val', new Address(NETWORKS.mainnet.nativeSac).toScVal()],
  ] as const) {
    const original = Reflect.get(object, key)
    Reflect.set(object, key, bad)
    await expect(run()).rejects.toThrow()
    Reflect.set(object, key, original)
  }
  vi.advanceTimersByTime(61000)
  await expect(run()).rejects.toThrow()
})

describe('contract archival and entry validation', () => {
  test('distinguishes active and archived Protocol 30 entries while verifying identity and hashes', async () => {
    const f = fixture()
    await expect(verifiedDeployment(f.server, TESTNET)).resolves.toMatchObject({
      instance: 'active', code: 'active', archivedEntries: [], ttlMarginLedgers: 10,
    })
    f.instanceEntry.liveUntilLedgerSeq = 0
    await expect(verifiedDeployment(f.server, TESTNET)).resolves.toMatchObject({
      instance: 'archived', code: 'active', archivedEntries: ['instance'], ttlMarginLedgers: 0,
    })
    f.instanceEntry.liveUntilLedgerSeq = f.sequence + 10
    f.codeEntry.liveUntilLedgerSeq = 0
    await expect(verifiedDeployment(f.server, TESTNET)).resolves.toMatchObject({
      instance: 'active', code: 'archived', archivedEntries: ['code'],
    })
    f.instanceEntry.liveUntilLedgerSeq = 0
    await expect(verifiedDeployment(f.server, TESTNET)).resolves.toMatchObject({
      instance: 'archived', code: 'archived', archivedEntries: ['instance', 'code'],
    })
    await expect(checkNetwork(f.server, TESTNET)).resolves.toBe(f.sequence)

    // Archived entries still enforce code hash and native SAC validation.
    f.code.code = Buffer.from('tampered')
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    f.code.code = Buffer.from('code')
    f.native.val = new Address(NETWORKS.mainnet.nativeSac).toScVal()
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
  })

  test('rejects missing, duplicate, extra, malformed and tampered entries', async () => {
    const f = fixture()
    // Missing instance or code
    f.setEntries([f.instanceEntry])
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    f.setEntries([f.codeEntry])
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    // Duplicate or extra entries
    f.setEntries([f.instanceEntry, f.instanceEntry])
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    f.setEntries([f.instanceEntry, f.codeEntry, f.codeEntry])
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    f.setEntries([f.instanceEntry, f.codeEntry])

    // Malformed liveUntilLedgerSeq
    for (const bad of [undefined, -1, 1.5, NaN, 0x100000000, 1, f.sequence - 1, f.sequence]) {
      f.instanceEntry.liveUntilLedgerSeq = bad as number | undefined
      await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    }
    f.instanceEntry.liveUntilLedgerSeq = f.sequence + 10

    // Malformed lastModifiedLedgerSeq
    for (const bad of [undefined, 0, -1, TESTNET.firstLedger - 1, f.sequence + 1]) {
      f.instanceEntry.lastModifiedLedgerSeq = bad as number | undefined
      await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    }
    f.instanceEntry.lastModifiedLedgerSeq = TESTNET.firstLedger

    // Wrong contract / durability on instance value
    const originalContract = f.instanceEntry.val.value.contract
    f.instanceEntry.val.value.contract = new Address(NETWORKS.mainnet.nativeSac).toScAddress()
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    f.instanceEntry.val.value.contract = originalContract

    f.instanceEntry.val.value.durability = xdr.ContractDataDurability.temporary
    await expect(verifiedDeployment(f.server, TESTNET)).rejects.toThrow(/UntrustedNetwork/)
    f.instanceEntry.val.value.durability = xdr.ContractDataDurability.persistent
  })

  test('validates archivedSorobanEntries indices, durability, ordering and protocol support', () => {
    const { instanceKey, codeKey } = contractKeys(TESTNET)
    const tempKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: new Address(TESTNET.checkout).toScAddress(),
      key: nativeToScVal('temp', { type: 'symbol' }),
      durability: xdr.ContractDataDurability.temporary,
    }))
    const accountKey = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({
      accountId: Keypair.random().xdrPublicKey(),
    }))
    const makeData = (readWrite: xdr.LedgerKey[], indices: number[]) => {
      const base = new SorobanDataBuilder().setReadWrite(readWrite).build()
      return new xdr.SorobanTransactionData({
        ...base,
        ext: xdr.SorobanTransactionDataExt.resourceExt(new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: indices })),
      })
    }

    // v0 has no archived entries even on older protocol.
    const v0 = new SorobanDataBuilder().setReadWrite([instanceKey]).build()
    expect(readArchivedEntries(v0, 22)).toEqual({ indices: [], keys: [] })

    // Valid persistent + code entries on Protocol 30.
    const valid = makeData([instanceKey, codeKey], [0, 1])
    expect(readArchivedEntries(valid, 30)).toEqual({
      indices: [0, 1],
      keys: [instanceKey.toXDR('base64'), codeKey.toXDR('base64')],
    })

    // Protocol < 23 rejects automatic restoration.
    expect(() => readArchivedEntries(valid, 22)).toThrow(/UntrustedNetwork/)
    // Empty resourceExt rejected.
    expect(() => readArchivedEntries(makeData([instanceKey], []), 30)).toThrow(/UntrustedNetwork/)
    // Unsorted, duplicate and out-of-bounds indices rejected.
    expect(() => readArchivedEntries(makeData([instanceKey, codeKey], [1, 0]), 30)).toThrow(/UntrustedNetwork/)
    expect(() => readArchivedEntries(makeData([instanceKey, codeKey], [0, 0]), 30)).toThrow(/UntrustedNetwork/)
    expect(() => readArchivedEntries(makeData([instanceKey], [1]), 30)).toThrow(/UntrustedNetwork/)
    expect(() => readArchivedEntries(makeData([instanceKey], [-1]), 30)).toThrow(/UntrustedNetwork/)
    // Non-persistent keys rejected.
    expect(() => readArchivedEntries(makeData([tempKey], [0]), 30)).toThrow(/UntrustedNetwork/)
    expect(() => readArchivedEntries(makeData([accountKey], [0]), 30)).toThrow(/UntrustedNetwork/)
  })

  test('verifies confidential, ZK verifying key, multi-asset, and legacy compliance instance storage', async () => {
    const { DEPLOYMENTS, ZK_CONFIDENTIAL_ASSET, COMPLIANCE_VK_HASH } = await import('./deployment.ts')
    const { TESTNET_ASSETS } = await import('./assets.ts')
    const unified = DEPLOYMENTS[1]!
    const legacy = DEPLOYMENTS[2]!
    const f = fixture()
    const storage = [
      f.native,
      {
        key: xdr.ScVal.scvVec([nativeToScVal('ConfidentialAsset', { type: 'symbol' }), new Address(ZK_CONFIDENTIAL_ASSET).toScVal()]),
        val: xdr.ScVal.scvBool(true),
      },
      ...TESTNET_ASSETS.map((a) => ({
        key: xdr.ScVal.scvVec([nativeToScVal('AllowedAsset', { type: 'symbol' }), new Address(a.contractId).toScVal()]),
        val: xdr.ScVal.scvBool(true),
      })),
    ]
    f.instanceEntry.val.value.val.value.storage = storage
    const key = xdr.ScVal.scvVec([nativeToScVal('ZkVk', { type: 'symbol' }), xdr.ScVal.scvBytes(Buffer.from(COMPLIANCE_VK_HASH, 'hex'))])
    const contract = new Address(unified.checkout).toScAddress()
    const durability = xdr.ContractDataDurability.persistent
    const vk = Buffer.alloc(1088, 1)
    const vkRow = {
      ...f.instanceEntry,
      key: xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key, durability })),
      val: { type: 'contractData', value: { contract, key, durability, val: xdr.ScVal.scvBytes(vk) } },
    }
    await expect(verifiedDeployment(f.server, unified)).rejects.toThrow(/UntrustedNetwork/)
    f.setEntries([f.instanceEntry, f.codeEntry, vkRow])
    await expect(verifiedDeployment(f.server, unified)).resolves.toMatchObject({ instance: 'active', code: 'active' })
    vkRow.val.value.val = xdr.ScVal.scvBytes(Buffer.alloc(vk.length))
    await expect(verifiedDeployment(f.server, unified)).rejects.toThrow(/UntrustedNetwork/)

    const legacyEntry = {
      ...f.instanceEntry,
      key: contractKeys(legacy).instanceKey,
      val: {
        ...f.instanceEntry.val,
        value: {
          ...f.instanceEntry.val.value,
          contract: new Address(legacy.checkout).toScAddress(),
          val: {
            ...f.instanceEntry.val.value.val,
            value: {
              ...f.instanceEntry.val.value.val.value,
              storage: [{ key: nativeToScVal('conf', { type: 'symbol' }), val: new Address(ZK_CONFIDENTIAL_ASSET).toScVal() }],
            },
          },
        },
      },
    }
    f.setEntries([legacyEntry, f.codeEntry])
    await expect(verifiedDeployment(f.server, legacy)).resolves.toMatchObject({ instance: 'active', code: 'active' })
  })
})
