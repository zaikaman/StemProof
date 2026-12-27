# CAP-87 Hybrid Post-Quantum (`Ed25519 + ML-DSA-44`) Live Testnet Acceptance

## Studio Publish and Buy

New public recordings use the musician's active local ML-DSA-44 key when one exists. Unlock it under **Rights & terms**. The wallet signs the key binding and the grant for the active unified Testnet deployment `testnet-p30-20261227-v4` (`CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ`). Both XLM and USDC use its eight-argument `checkout_v4`. The registry below is a separate historical contract, so Studio sends the public key inline even after registration. The passphrase and private key stay on the musician's device.

The catalog migration `012_catalog_pq_proof.sql` preserves each listing's public proof across key rotation. Buyers can inspect the key under **License terms**. A mix needs one settlement asset and one checkout contract. Existing v3 recordings retain their original signatures. The normal manifest size limit still applies, including inline evidence. A hybrid grant alone does not satisfy a policy requiring a hybrid edition.

Run `pnpm build`, then `pnpm exec playwright test pq-hybrid.spec.ts` and `pnpm exec vitest run tests/service/pq-checkout.test.ts`. These local checks cover publishing, retry, catalog storage, transaction construction and offline signature checks. They do not broadcast a payment. The historical transactions below cover the separate registry deployment.

## Testnet registry deployment

- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`)
- **Deployment Epoch**: `testnet-p30-20261226-v4-pq`
- **Contract ID**: `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K`
- **Native SAC**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **WASM Hash**: `64872179b7aec3ba3eb22dd1a23eadd9caff2d314c02d7f018b34ea199d33f00` (`17,008 B` optimized)

## Live Deployment Transactions

| Step | Transaction Hash | Ledger | Fee (stroops) |
| --- | --- | ---: | ---: |
| Upload WASM | `9250d71bb4a3dbd3345a5d7119fd8dbaeff885c62ca77415d6011312ef9795d5` | `6440618` | `15569340` |
| Deploy contract | `9dfeb015165075c2c259e17172b152315fea5ed7c95589d9de815532a0a73a4a` | `6440619` | `29741` |

## Live Hybrid PQ Rehearsal (`register_pq_key` + `get_pq_key` + `checkout_v4`)

| Step | Account / Key ID | Transaction Hash | Ledger | Fee (stroops) | Result |
| --- | --- | --- | ---: | ---: | --- |
| Payer `register_pq_key` | `GBEH4MAHTUPBW2Q6USEWCXLNK3ESBAWMJQQE3IS2XEMMLAMDZHHC7BP7` / `5441a7c4377660b14f7e408e634fdb7d31f711f47bd2425a5cf888f1c51e7a87` | `7990b5e9563a8ac36e1e0e4d8e15607e0b3814b6a36c5b54a4894afce9924a63` | `6441034` | `195455` | `get_pq_key` readback exact match |
| Musician 0 `register_pq_key` | `GDCZUMVF4VRDJBGNWZJLPLUJFPN65AQXLEQ4IBZHZX4VM4QRKNDZFEF2` / `8e96753f30b486877e36d82f276869317769e533e82c6577560cac3439386859` | `ccac6101acdcd73486b2e65407dd2205417aef543adce328920ea4f9acd9e4ed` | `6441037` | `195455` | `get_pq_key` readback exact match |
| Mixed `checkout_v4` (slot 0 registered + slot 1 unfunded inline fallback) | Order `c82151ca3cca226eb40d6e5b34380ef32bcedfaadca5ec6a3260f6f66b9fd526`, Digest `9ad03994d737d467df8de39115d7d86a72ec8916c3a0f4e7249d19df7673d159` | `d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6` | `6441039` | `88348` | `inlineKeyCount: 1`; unfunded musician `GAXM72DUAD2CBUFTTLYXXLNWS3ESNDTC3HZCR274DRESOGC4EZUTDWAH` (`39511c8e...`) created atomically with `2.0000000 XLM` |

## Resource Gate (`dist/quality/checkout-costs.json`)

- 16-license registry-backed hybrid: `47,868,908` CPU (`<= 100M`), `2,156,849 B` mem (`<= 40 MiB`), `0 B` disk reads (`<= 200 KB`), `62,620 B` est. tx size (`<= 132,096 B`).
- 16-license worst-case all-inline hybrid: `61,031,264` CPU (`<= 100M`), `2,030,393 B` mem (`<= 40 MiB`), `0 B` disk reads (`<= 200 KB`), `83,612 B` est. tx size (`<= 132,096 B`).

## Automated Parity Checks Verified

- `cargo test --locked --offline -p stemproof-arrangement-checkout test_pq`
- `cargo test --locked --offline -p stemproof-package --test pq_tables`
- `cargo test --locked --offline -p stemproof-verification --test pq`
- `pnpm exec vitest run apps/studio/src/catalog/PqKeyStatus.test.tsx packages/stellar/src/pqTx.test.ts apps/workspace-service/src/pqKeys.test.ts tests/parity/pq.test.ts`
