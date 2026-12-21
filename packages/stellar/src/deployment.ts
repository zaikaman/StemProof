import { TESTNET_IDENTITY } from './identity.ts'

export const TESTNET = Object.freeze({
  ...TESTNET_IDENTITY,
  rpcUrl: 'https://soroban-testnet.stellar.org',
})

// Optimized private-offers artifact verified against the Testnet upload.
export const PRIVATE_OFFERS_WASM = 'eb70f7c8e3ea825cba82944343885e017518dac70c812d271a6d0bf1ddc6dd25'

// Independent Testnet deployment. Keep historical purchases pinned to TESTNET.
export const HISTORICAL_ARRANGEMENT = Object.freeze({
  ...TESTNET,
  epoch: 'testnet-p30-20261219-v3-1',
  checkout: 'CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF',
  deploymentWasmHash: '0be385d35aa132b0c0e3e9f54b71f4354d27cd57037ea21a6b29a549573f88df',
  firstLedger: 6334216,
})

export const ARRANGEMENT = Object.freeze({
  ...TESTNET,
  epoch: 'testnet-p30-20261221-v3-2',
  checkout: 'CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7',
  deploymentWasmHash: PRIVATE_OFFERS_WASM,
  firstLedger: 6360655,
})
