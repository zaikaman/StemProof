import { TESTNET_ASSETS } from './assets.ts'
import { Address, Asset, Networks, hash, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { COMPLIANCE_VK_HASH, DEPLOYMENTS, HISTORICAL_COMPLIANCE, ZK_CONFIDENTIAL_ASSET, type Profile } from './deployment.ts'
import { NETWORKS, TESTNET_RPC } from './identity.ts'
import { CheckoutError } from './errors.ts'
import type { Purchase } from './types.ts'

export type { Profile } from './deployment.ts'

function requireTrusted(value: unknown): asserts value {
  if (!value) throw new CheckoutError('UntrustedNetwork')
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const passphrases = { testnet: Networks.TESTNET, mainnet: Networks.PUBLIC }
for (const network of Object.values(NETWORKS)) {
  const passphrase = passphrases[network.network]
  requireTrusted(passphrase === network.networkPassphrase &&
    hex(hash(Buffer.from(passphrase))) === network.networkId &&
    Asset.native().contractId(passphrase) === network.nativeSac)
}

export function resolveProfile(epoch: string): Profile {
  const record = DEPLOYMENTS.find(p => p.epoch === epoch)
  requireTrusted(record)
  return record
}

export function assertProfile(profile: Profile, order?: Purchase) {
  const record = resolveProfile(profile.epoch)
  requireTrusted((Object.keys(record) as (keyof Profile)[]).every(key => profile[key] === record[key]))
  if (order) requireTrusted(order.networkId === record.networkId && order.checkout === record.checkout &&
    order.nativeSac === record.nativeSac)
}

export function assertActive(profile: Profile, order?: Purchase) {
  assertProfile(profile, order)
  requireTrusted(profile.status === 'active')
}

// A transport shares its budget and outage state only within one approved endpoint revision.
// An outage is surfaced to the caller. Never retry a submission behind the journal.
const transports = new Map<string, rpc.Server>()
const managedServers = new WeakSet<NetworkReader>()
const HEAD_CACHE_MS = 3000
const headCache = new WeakMap<NetworkReader, Map<string, { expiresAt: number; head: Head }>>()
const headInFlight = new WeakMap<NetworkReader, Map<string, Promise<Head>>>()
export function rpcServer(profile: Profile) {
  assertProfile(profile)
  const { url, revision } = TESTNET_RPC
  requireTrusted(profile.network === 'testnet' && profile.rpcUrl === url && new URL(url).protocol === 'https:')
  const key = JSON.stringify([profile.networkId, url, revision])
  const existing = transports.get(key)
  if (existing) {
    requireTrusted(existing.serverURL.href === new URL(url).href)
    return existing
  }
  const server = new rpc.Server(url, { timeout: 10000 })
  server.httpClient.defaults.maxRedirects = 0
  let reset = 0, remaining = 0, failures = 0, blockedUntil = 0
  server.httpClient.interceptors.request.use(config => {
    const now = Date.now()
    if (now >= reset) {
      reset = now + 1000
      remaining = 100
    }
    requireTrusted(now >= blockedUntil && remaining-- > 0 && server.serverURL.href === new URL(url).href)
    return config
  })
  server.httpClient.interceptors.response.use(response => {
    failures = 0
    return response
  }, error => {
    if (!(error instanceof CheckoutError) && ++failures >= 3) {
      blockedUntil = Date.now() + 10000
      failures = 0
    }
    throw error
  })
  managedServers.add(server)
  transports.set(key, server)
  return server
}

type Head = rpc.Api.GetLatestLedgerResponse
type NetworkReader = Pick<rpc.Server, 'getNetwork' | 'getHealth' | 'getLatestLedger' | 'getLedgerEntries'>

export function checkLedger(profile: Profile, ledger: Head) {
  assertProfile(profile)
  const header = ledger.headerXdr
  requireTrusted(Number.isSafeInteger(ledger.sequence) && ledger.sequence >= profile.firstLedger &&
    String(ledger.protocolVersion) === String(profile.protocol) &&
    Number.isSafeInteger(Number(ledger.closeTime)) && Math.abs(Number(ledger.closeTime) - Date.now()/1000) <= 60 &&
    header.ledgerSeq === ledger.sequence && header.ledgerVersion === profile.protocol &&
    String(header.scpValue.closeTime) === String(ledger.closeTime) &&
    hex(hash(header.toXDR())) === ledger.id)
}

async function checkpoint(head: Head) {
  // Check the parent to allow Horizon one ledger of ingestion latency.
  const sequence = head.sequence - 1
  const response = await fetch(TESTNET_RPC.checkpoint + sequence, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
  })
  requireTrusted(response.ok)
  const record = await response.json()
  requireTrusted(record.sequence === sequence && record.hash === hex(head.headerXdr.previousLedgerHash.value))
}

export const MIN_AUTO_RESTORE_PROTOCOL = 23

export type EntryLifetime = 'active' | 'archived'
export interface DeploymentState {
  head: Head
  ttlMarginLedgers: number
  instance: EntryLifetime
  code: EntryLifetime
  archivedEntries: readonly ('instance' | 'code')[]
}
export interface ArchivedEntries {
  indices: number[]
  keys: string[]
}

export function contractKeys(profile: Profile) {
  const instanceKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(profile.checkout).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
  }))
  const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({
    hash: Buffer.from(profile.deploymentWasmHash, 'hex'),
  }))
  return { instanceKey, codeKey }
}

/** Validate SorobanTransactionData automatic-restoration indices against readWrite keys. */
export function readArchivedEntries(data: xdr.SorobanTransactionData, protocol: number): ArchivedEntries {
  if (data.ext.type === 'v0') return { indices: [], keys: [] }
  requireTrusted(data.ext.type === 'resourceExt' &&
    Number.isSafeInteger(protocol) && protocol >= MIN_AUTO_RESTORE_PROTOCOL)
  const raw = data.ext.value.archivedSorobanEntries
  requireTrusted(Array.isArray(raw) && raw.length > 0)
  const readWrite = data.resources.footprint.readWrite
  const keys: string[] = []
  let prev = -1
  for (const idx of raw) {
    requireTrusted(Number.isSafeInteger(idx) && idx > prev && idx < readWrite.length)
    const key = readWrite[idx]!
    requireTrusted(key.type === 'contractCode' ||
      (key.type === 'contractData' && key.value.durability.name === 'persistent'))
    keys.push(key.toXDR('base64'))
    prev = idx
  }
  return { indices: [...raw], keys }
}

async function contract(server: NetworkReader, profile: Profile, sequence: number): Promise<Omit<DeploymentState, 'head'>> {
  const { instanceKey, codeKey } = contractKeys(profile)
  // The v4 contract registers each verifying key in persistent storage,
  // independently of the instance's asset flags.
  const vkKey = 'confidential' in profile ? xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(profile.checkout).toScAddress(),
    key: xdr.ScVal.scvVec([
      nativeToScVal('ZkVk', { type: 'symbol' }),
      xdr.ScVal.scvBytes(Buffer.from(COMPLIANCE_VK_HASH, 'hex')),
    ]),
    durability: xdr.ContractDataDurability.persistent,
  })) : undefined
  const keys = vkKey ? [instanceKey, codeKey, vkKey] : [instanceKey, codeKey]
  const rows = await server.getLedgerEntries(...keys)
  requireTrusted(Number.isSafeInteger(rows.latestLedger) && Math.abs(rows.latestLedger - sequence) <= 5)
  requireTrusted(Array.isArray(rows.entries) && rows.entries.length === keys.length)
  const minLive = Math.max(sequence, rows.latestLedger)
  let ttlMarginLedgers = Number.MAX_SAFE_INTEGER
  const allowArchived = Number.isSafeInteger(profile.protocol) && profile.protocol >= MIN_AUTO_RESTORE_PROTOCOL
  function readEntry(key: xdr.LedgerKey, minModified: number): { val: xdr.LedgerEntryData; lifetime: EntryLifetime } {
    const encoded = key.toXDR('base64')
    const matches = rows.entries.filter(e => e.key.toXDR('base64') === encoded)
    requireTrusted(matches.length === 1)
    const row = matches[0]!
    const ttl = row.liveUntilLedgerSeq
    requireTrusted(Number.isSafeInteger(ttl) && ttl! >= 0 && ttl! <= 0xffffffff)
    ttlMarginLedgers = Math.min(ttlMarginLedgers, Math.max(0, ttl! - minLive))
    requireTrusted(Number.isSafeInteger(row.lastModifiedLedgerSeq) &&
      row.lastModifiedLedgerSeq! >= minModified && row.lastModifiedLedgerSeq! <= minLive)
    if (ttl === 0) {
      requireTrusted(allowArchived)
      return { val: row.val, lifetime: 'archived' }
    }
    requireTrusted(ttl! > minLive)
    return { val: row.val, lifetime: 'active' }
  }
  const code = readEntry(codeKey, 1)
  requireTrusted(code.val.type === 'contractCode' && hex(code.val.value.hash.value) === profile.deploymentWasmHash &&
    hex(hash(code.val.value.code)) === profile.deploymentWasmHash)
  const instance = readEntry(instanceKey, profile.firstLedger)
  requireTrusted(instance.val.type === 'contractData' &&
    instance.val.value.contract.toXDR('base64') === new Address(profile.checkout).toScAddress().toXDR('base64') &&
    instance.val.value.key.toXDR('base64') === xdr.ScVal.scvLedgerKeyContractInstance().toXDR('base64') &&
    instance.val.value.durability.name === 'persistent' &&
    instance.val.value.val.type === 'scvContractInstance')
  const { executable, storage } = instance.val.value.val.value
  const nativeKey = xdr.ScVal.scvVec([nativeToScVal('Native', { type: 'symbol' })]).toXDR('base64')
  const native = storage?.filter(entry => entry.key.toXDR('base64') === nativeKey)
  requireTrusted(executable.type === 'contractExecutableWasm' &&
    hex(executable.value.value) === profile.deploymentWasmHash)
  // Historical mode 2 has no public transfer path. Verify its legacy token key
  // rather than trusting an unused native SAC entry.
  if (profile.epoch === HISTORICAL_COMPLIANCE.epoch) {
    const tokenKey = nativeToScVal('conf', { type: 'symbol' }).toXDR('base64')
    const tokens = storage?.filter(entry => entry.key.toXDR('base64') === tokenKey)
    requireTrusted(tokens?.length === 1 && native?.length === 0 &&
      tokens[0]!.val.toXDR('base64') === new Address(ZK_CONFIDENTIAL_ASSET).toScVal().toXDR('base64'))
  } else {
    requireTrusted(native?.length === 1 &&
      native[0]!.val.toXDR('base64') === new Address(profile.nativeSac).toScVal().toXDR('base64'))
  }
  if (vkKey) {
    const confKey = xdr.ScVal.scvVec([
      nativeToScVal('ConfidentialAsset', { type: 'symbol' }),
      new Address(ZK_CONFIDENTIAL_ASSET).toScVal(),
    ])
    const confFlag = storage?.find(entry => entry.key.toXDR('base64') === confKey.toXDR('base64'))?.val
    requireTrusted(confFlag?.type === 'scvBool' && confFlag.value)
    const vk = readEntry(vkKey, profile.firstLedger)
    requireTrusted(vk.lifetime === 'active' && vk.val.type === 'contractData' &&
      vk.val.value.contract.toXDR('base64') === vkKey.value.contract.toXDR('base64') &&
      vk.val.value.key.toXDR('base64') === vkKey.value.key.toXDR('base64') &&
      vk.val.value.durability.name === 'persistent' && vk.val.value.val.type === 'scvBytes' &&
      hex(hash(vk.val.value.val.bytes.value)) === COMPLIANCE_VK_HASH)
  }
  if ('multiAsset' in profile) {
    for (const asset of TESTNET_ASSETS) {
      const key = xdr.ScVal.scvVec([nativeToScVal('AllowedAsset', { type: 'symbol' }), new Address(asset.contractId).toScVal()])
      const flag = storage?.find(entry => entry.key.toXDR('base64') === key.toXDR('base64'))?.val
      requireTrusted(flag?.type === 'scvBool' && flag.value)
    }
  }
  const archivedEntries: ('instance' | 'code')[] = []
  if (instance.lifetime === 'archived') archivedEntries.push('instance')
  if (code.lifetime === 'archived') archivedEntries.push('code')
  return { instance: instance.lifetime, code: code.lifetime, archivedEntries, ttlMarginLedgers }
}

export async function verifiedNetworkHead(server: NetworkReader, profile: Profile) {
  assertProfile(profile)
  const useCache = managedServers.has(server)
  const cacheKey = useCache ? `${profile.epoch}:${profile.networkId}:${profile.checkout}` : ''
  if (useCache) {
    const cached = headCache.get(server)?.get(cacheKey)
    if (cached && Date.now() < cached.expiresAt) return cached.head
    const existing = headInFlight.get(server)?.get(cacheKey)
    if (existing) return existing
  }
  const fetchHead = (async () => {
    const [network, health, head] = await Promise.all([
      server.getNetwork(), server.getHealth(), server.getLatestLedger(),
    ])
    requireTrusted(network.passphrase === profile.networkPassphrase &&
      String(network.protocolVersion) === String(profile.protocol))
    checkLedger(profile, head)
    requireTrusted(health.status === 'healthy' && Number.isSafeInteger(health.oldestLedger) &&
      Number.isSafeInteger(health.latestLedger) && Number.isSafeInteger(health.ledgerRetentionWindow) &&
      health.oldestLedger > 0 && health.oldestLedger <= Math.min(head.sequence, health.latestLedger) &&
      health.latestLedger - health.oldestLedger <= health.ledgerRetentionWindow &&
      health.ledgerRetentionWindow > 0 && Math.abs(health.latestLedger - head.sequence) <= 5)
    await checkpoint(head)
    if (useCache) {
      let bucket = headCache.get(server)
      if (!bucket) {
        bucket = new Map()
        headCache.set(server, bucket)
      }
      bucket.set(cacheKey, { expiresAt: Date.now() + HEAD_CACHE_MS, head })
    }
    return head
  })()
  if (!useCache) return fetchHead
  let flights = headInFlight.get(server)
  if (!flights) {
    flights = new Map()
    headInFlight.set(server, flights)
  }
  flights.set(cacheKey, fetchHead)
  try {
    return await fetchHead
  } finally {
    if (flights.get(cacheKey) === fetchHead) flights.delete(cacheKey)
  }
}

export async function verifiedDeployment(server: NetworkReader, profile: Profile): Promise<DeploymentState> {
  const head = await verifiedNetworkHead(server, profile)
  const state = await contract(server, profile, head.sequence)
  return { head, ...state }
}

export async function verifiedHead(server: NetworkReader, profile: Profile) {
  return (await verifiedDeployment(server, profile)).head
}

export async function checkNetwork(server: NetworkReader, profile: Profile, observe?: (state: DeploymentState) => void) {
  const state = await verifiedDeployment(server, profile)
  observe?.(state)
  return state.head.sequence
}

export function testnetTxUrl(txHash: string): string {
  return NETWORKS.testnet.explorer + 'tx/' + encodeURIComponent(txHash.trim())
}

export function testnetAccountUrl(account: string): string {
  return NETWORKS.testnet.explorer + 'account/' + encodeURIComponent(account.trim())
}

export function testnetContractUrl(contractId: string): string {
  return NETWORKS.testnet.lab + encodeURIComponent(contractId.trim())
}
