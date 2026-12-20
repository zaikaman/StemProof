import { TESTNET_IDENTITY } from './identity.ts'

export const TESTNET = Object.freeze({
  ...TESTNET_IDENTITY,
  rpcUrl: 'https://soroban-testnet.stellar.org',
})

// Independent Testnet deployment. Keep historical purchases pinned to TESTNET.
export const ARRANGEMENT = Object.freeze({
  ...TESTNET,
  epoch: 'testnet-p30-20261219-v3-1',
  checkout: 'CCEHMZDJYBGYIRV2BFAUZKR43BGLH2RLWT4VQHDVMCJ6IX6BHJHBDJKF',
  deploymentWasmHash: '0be385d35aa132b0c0e3e9f54b71f4354d27cd57037ea21a6b29a549573f88df',
  firstLedger: 6334216,
})
