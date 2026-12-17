// Independently enrolled Protocol 30 deployment. A testnet reset requires a new profile.
export const LEGACY_TESTNET_IDENTITY = Object.freeze({
  epoch: 'testnet-p30-20261215',
  networkPassphrase: 'Test SDF Network ; September 2015',
  networkId: 'cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472',
  checkout: 'CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ',
  nativeSac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  deploymentWasmHash: 'e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1',
  protocol: 30,
  firstLedger: 6249449,
})

export const TESTNET_IDENTITY = Object.freeze({
  ...LEGACY_TESTNET_IDENTITY,
  epoch: 'testnet-p30-20261217',
  checkout: 'CAOVXXJVZ5LMXMO6S2YRCVTW6FNKNLXHSQ7UVS3LLO5AY5IRHCSTPF7V',
  deploymentWasmHash: '400f862bb6982f920f2d5d510005afd40fab13d7dfb2caf081df8f2b6daf8eb7',
  firstLedger: 6290062,
})
