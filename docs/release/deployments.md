# Stellar Testnet deployments

## Campaign smart account, 27 December 2026

[Deployment, signed refusal checks and delegated payment](../acceptance/cap71-smart-account.md) cover the new executable and the account at `CCPJT6N3SCFH3SR7KJ5B5BNWRRYJCQAZOKDSPTGUHLMUJ4I46LIQ63KD`. The checkout was unchanged. Previous account instances cannot be upgraded in place.

## Unified arrangement checkout · 27 December 2026

The [v4 deployment record](../../fixtures/trust/v4-deployment.json) identifies `testnet-p30-20261227-v4` at `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ`. The [deployment transaction](https://horizon-testnet.stellar.org/transactions/164910b728cd5d3fe40b4da90928134cbb72c3649f60c5f887a2ba6d5740b1f6) is at ledger 6468392. Compare the optimized `target/v4/stemproof_arrangement_checkout.wasm` SHA-256 with `wasmHash` in that record.

Check `/api/v3/capabilities` for this profile and `/api/v2/capabilities` for the separate three-slot checkout below. The [release audit](checklist.md) traces both purchases. Preserve the original epoch, policy and validators when reviewing older orders.

## Private and standing arrangement grants

This v3 deployment is retained for recovery. New Studio arrangements use the unified v4 checkout above.

Protocol 30 profile `testnet-p30-20261221-v3-2` uses [contract CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7](https://lab.stellar.org/r/testnet/contract/CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7). The [WASM upload](https://stellar.expert/explorer/testnet/tx/2a823574b200bda66988799df4a8cc0ba2be8ac6c4a5c33bc22d0149fab670b9) succeeded at ledger 6360650. The [constructor](https://stellar.expert/explorer/testnet/tx/bcef9b51f0290af22c711d3e0538638730f1cd7737cf157f55f1d08fcc266f1c) enrolled the native XLM asset contract at ledger 6360655.

The [deployment record](../../fixtures/trust/private-deployment.json) includes the verified code hash, contract, native asset, ledger and constructor fee in stroops. The contract fetched from Testnet matched the optimized build byte for byte. Run `./scripts/build-contract.ps1 -Check` and compare `target/private-offers/stemproof_arrangement_checkout.wasm` against the record. Historical multitrack orders continue to use `testnet-p30-20261219-v3-1`. The original campaign pair retains the deployment below.

## Marketplace checkout v2.1 deployment

Stellar Testnet Protocol 30, testnet-p30-20261218-v2-1. [Deployment transaction](https://stellar.expert/explorer/testnet/tx/c9b0c5cb692a51968ed9c0ce9cbb0298811e39dbf1b1405bd8f6f5aa82c63924) at ledger 6301544. The [deployment record](../../fixtures/trust/deployment.json) pins the instance used by both fixture purchases.

- Checkout CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ
- Native SAC CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
- Optimized WASM SHA-256 b8501c885aab74800352a375f35df7e986be45db091f3977dddd0a29643b8115

Run ./scripts/build-contract.ps1 -Check and compare the resulting hash. Recheck the instance after a network reset. The archived demo uses its original policy and validators.

## Trust assumptions

The collector supplies evidence. The offline verifier checks that evidence under the reviewer’s policy and validator set. The Testnet quorum depends on one organization. A matching signature identifies the key used to authorize a grant and cannot establish copyright ownership. A review link grants access to its holder and comments use self-reported names.

Use the [Marketplace, Studio and Dashboard walkthrough](../guides/campaign-workflow.md) and [client handoff](../guides/commercial-editions.md#share-a-client-review) to check this deployment. Compare the [transaction records](transactions.md) for the three-payment historical example and the two-payment self-owned example.
