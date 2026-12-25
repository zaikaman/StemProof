import { TESTNET_IDENTITY, TESTNET_RPC } from './identity.ts'

export const TESTNET = Object.freeze({
  ...TESTNET_IDENTITY,
  rpcUrl: TESTNET_RPC.url,
})

// Optimized private-offers artifact verified against the Testnet upload.
export const PRIVATE_OFFERS_WASM = 'eb70f7c8e3ea825cba82944343885e017518dac70c812d271a6d0bf1ddc6dd25'

// Independent Testnet deployment. Keep historical purchases pinned to TESTNET.
export const HISTORICAL_ARRANGEMENT = Object.freeze({
  ...TESTNET,
  family: 'arrangement', manifestVersion: 3, minLicenses: 1, maxLicenses: 16, grantedFlags: 1023,
  allowedFlags: 1023, privateOffers: false, status: 'recovery-only',
  epoch: 'testnet-p30-20261219-v3-1',
  checkout: 'CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF',
  deploymentWasmHash: '0be385d35aa132b0c0e3e9f54b71f4354d27cd57037ea21a6b29a549573f88df',
  firstLedger: 6334216,
})

export const V4_PQ_WASM = '64872179b7aec3ba3eb22dd1a23eadd9caff2d314c02d7f018b34ea199d33f00'

export const ARRANGEMENT = Object.freeze({
  ...TESTNET,
  family: 'arrangement', manifestVersion: 3, minLicenses: 1, maxLicenses: 16, grantedFlags: 1023,
  allowedFlags: 2047, privateOffers: true, status: 'active',
  epoch: 'testnet-p30-20261221-v3-2',
  checkout: 'CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7',
  deploymentWasmHash: PRIVATE_OFFERS_WASM,
  firstLedger: 6360655,
})

export const ARRANGEMENT_V4_PQ = Object.freeze({
  ...TESTNET,
  family: 'arrangement', manifestVersion: 4, minLicenses: 1, maxLicenses: 16, grantedFlags: 1023,
  allowedFlags: 2047, privateOffers: true, pqHybrid: true, status: 'active',
  epoch: 'testnet-p30-20261226-v4-pq',
  checkout: 'CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K',
  deploymentWasmHash: V4_PQ_WASM,
  firstLedger: 6440619,
})

export const DEPLOYMENTS = Object.freeze([TESTNET, HISTORICAL_ARRANGEMENT, ARRANGEMENT, ARRANGEMENT_V4_PQ] as const)
export type Profile = (typeof DEPLOYMENTS)[number]

export function arrangementProfile(epoch: string) {
  const profile = DEPLOYMENTS.find(record => record.epoch === epoch)
  if (profile?.family !== 'arrangement') throw Error('Unknown arrangement deployment')
  return profile
}
