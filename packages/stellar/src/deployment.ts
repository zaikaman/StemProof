import { TESTNET_IDENTITY } from './identity.ts'

export const TESTNET = Object.freeze({
  ...TESTNET_IDENTITY,
  rpcUrl: 'https://soroban-testnet.stellar.org',
})
