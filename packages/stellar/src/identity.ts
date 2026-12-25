export const NETWORKS = Object.freeze({
  testnet: Object.freeze({
    network: 'testnet',
    networkPassphrase: 'Test SDF Network ; September 2015',
    networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
    nativeSac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    explorer: 'https://stellar.expert/explorer/testnet/',
    lab: 'https://lab.stellar.org/r/testnet/contract/',
  }),
  mainnet: Object.freeze({
    network: 'mainnet',
    networkPassphrase: 'Public Global Stellar Network ; September 2015',
    networkId: '7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979',
    nativeSac: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
    explorer: 'https://stellar.expert/explorer/public/',
    lab: 'https://lab.stellar.org/r/public/contract/',
  }),
})

export type Network = keyof typeof NETWORKS

export const TESTNET_ORIGIN = 'https://stemproof.vercel.app'

export function assertStudioOrigin(value: string) {
  const url = new URL(value)
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== value || (!loopback && value !== TESTNET_ORIGIN)) throw Error('Invalid studio origin')
  return value
}

// Browser transports are public. Archive and collector settings stay server-side.
export const TESTNET_RPC = Object.freeze({
  url: 'https://soroban-testnet.stellar.org',
  checkpoint: 'https://horizon-testnet.stellar.org/ledgers/',
  revision: 1,
})

export const TESTNET_TRUST = Object.freeze({
  validatorFileSha256: '786131630c44fa78204ca057a24f6d32d01ed619de87a10f50d242174bcafecb',
  ledgerWindow: 1500,
})

export const TESTNET_IDENTITY = Object.freeze({
  ...NETWORKS.testnet,
  family: 'three-slot', manifestVersion: 2, minLicenses: 3, maxLicenses: 3,
  allowedFlags: 255, grantedFlags: 255, privateOffers: false, status: 'active',
  protocol: 30,
  epoch: 'testnet-p30-20261218-v2-1',
  checkout: 'CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ',
  deploymentWasmHash: 'b8501c885aab74800352a375f35df7e986be45db091f3977dddd0a29643b8115',
  firstLedger: 6301544,
})
