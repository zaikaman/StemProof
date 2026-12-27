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
export const V4_SA_WASM = '26e797af65ec1521cadd3ad3bf980a9053b0d20ce677fd898c00bd3248fe92f2'

export const ARRANGEMENT = Object.freeze({
  ...TESTNET,
  family: 'arrangement', manifestVersion: 3, minLicenses: 1, maxLicenses: 16, grantedFlags: 1023,
  allowedFlags: 2047, privateOffers: true, status: 'recovery-only',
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

export const HISTORICAL_ARRANGEMENT_ASSETS = Object.freeze({
  ...ARRANGEMENT_V4_PQ,
  epoch: 'testnet-p30-20261226-v4-assets',
  checkout: 'CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3',
  deploymentWasmHash: '7109a8231ed5070991dbc2d21cbd4c78f9a820e54269279be9ec10cc261f97e1',
  firstLedger: 6447196,
  status: 'recovery-only',
  multiAsset: true,
})

export const ARRANGEMENT_ASSETS = Object.freeze({
  ...ARRANGEMENT_V4_PQ,
  epoch: 'testnet-p30-20261226-v4-assets-2',
  checkout: 'CBEBONK465QDO4GXKWB7YEKDW2P7BQFICVIRSUPDLFW4RFWNY7HB4XYP',
  deploymentWasmHash: 'b01ea4f9c650f3d72c2c12eb458e9cf80f2b1c80157262c4e8a49a1e1aebb70b',
  firstLedger: 6447763,
  status: 'recovery-only',
  multiAsset: true,
})

export const ARRANGEMENT_V4_SA = Object.freeze({
  ...ARRANGEMENT_V4_PQ,
  epoch: 'testnet-p30-20261226-v4-sa',
  checkout: 'CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V',
  deploymentWasmHash: V4_SA_WASM,
  firstLedger: 6448900,
  multiAsset: true,
  smartAccountPayer: true,
})

// One public catalog for wallet and delegated purchases. The single-recording
// confidential deployments are settlement modes for separately approved offers.
export const CATALOG = ARRANGEMENT_V4_SA

export const confidentialProfile = Object.freeze({
  ...ARRANGEMENT_V4_PQ,
  firstLedger: 6456311,
  maxLicenses: 1,
  epoch: 'testnet-p30-20261227-zk-confidential',
  checkout: 'CCXCWODGGUFHJMBGWBSRUGWXDE7EZWWIIMLPGRJEAIMWDKJ5W5SL4YBK',
  assetContract: 'CDUIFLPIHGEYN2YUCOW6L63XELRJ5QF2IDTBYG6K4EZYE5KTWLVUP4QZ',
  deploymentWasmHash: 'f18c6cf78fb758645b79c981b3bb0c7d4ac54da1d6ad0bfc879ed832d51f348f',
})

export const complianceProfile = Object.freeze({
  ...confidentialProfile,
  firstLedger: 6457868,
  epoch: 'testnet-p30-20261227-compliance',
  checkout: 'CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK',
  deploymentWasmHash: '509a724bb838c30119ca5bd873ee4ac0c415411540bf82ced0ec833ff96cdf92',
})

export const DEPLOYMENTS = Object.freeze([TESTNET, HISTORICAL_ARRANGEMENT, ARRANGEMENT, ARRANGEMENT_V4_PQ, HISTORICAL_ARRANGEMENT_ASSETS, ARRANGEMENT_ASSETS, ARRANGEMENT_V4_SA, confidentialProfile, complianceProfile] as const)
export type Profile = (typeof DEPLOYMENTS)[number]

export function arrangementProfile(epoch: string) {
  const profile = DEPLOYMENTS.find(record => record.epoch === epoch)
  if (profile?.family !== 'arrangement') throw Error('Unknown arrangement deployment')
  return profile
}
