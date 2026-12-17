# Standing grants deployment

Stellar Testnet Protocol 30, testnet-p30-20261217-v2. [Deployment transaction](https://stellar.expert/explorer/testnet/tx/6f5ff627296477da24b6a5cd6749172cf6e602347185420f1ac98628cfb1452f) at ledger 6297780. The [deployment record](../../fixtures/trust/deployment.json) pins the instance used by both fixture purchases.

- Checkout CCVS2KKPBXL7MNUITYYMWUTF3QA2DHXMZ47PMPBPQEQ7VFHCN3OI3PHP
- Native SAC CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
- Optimized WASM SHA-256 a8e7e17dd1c33e1feb0961e812fe976211fc8290c4c4a625ab75f97218307d87

Run ./scripts/build-contract.ps1 -Check and compare the resulting hash. Recheck the instance after a network reset. The archived demo uses its original policy and validators.
