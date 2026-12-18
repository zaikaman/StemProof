# Marketplace checkout v2.1 deployment

Stellar Testnet Protocol 30, testnet-p30-20261218-v2-1. [Deployment transaction](https://stellar.expert/explorer/testnet/tx/c9b0c5cb692a51968ed9c0ce9cbb0298811e39dbf1b1405bd8f6f5aa82c63924) at ledger 6301544. The [deployment record](../../fixtures/trust/deployment.json) pins the instance used by both fixture purchases.

- Checkout CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ
- Native SAC CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
- Optimized WASM SHA-256 b8501c885aab74800352a375f35df7e986be45db091f3977dddd0a29643b8115

Run ./scripts/build-contract.ps1 -Check and compare the resulting hash. Recheck the instance after a network reset. The archived demo uses its original policy and validators.

## Trust assumptions

The collector supplies evidence. The offline verifier checks that evidence under the reviewer’s policy and validator set. The Testnet quorum depends on one organization. A matching signature identifies the key used to authorize a grant and cannot establish copyright ownership. A review link grants access to its holder and comments use self-reported names.

Use the [Marketplace, Studio and Dashboard walkthrough](../../README.md#work-with-a-new-campaign) and [client handoff](../../README.md#share-a-client-review) to check this deployment. Compare the [transaction records](transactions.md) for the three-payment historical example and the two-payment self-owned example.
