# CAP-87 hybrid post-quantum grants

## Studio Publish and Buy

New public recordings use the musician's active local ML-DSA-44 key when one exists. Unlock it under **Rights & terms**. The wallet signs the key binding and the grant for the [active checkout](../release/deployments.md). Both XLM and USDC use its eight-argument `checkout_v4`. Studio sends the public key inline when required. The passphrase and private key stay on the musician's device.

The catalog migration `012_catalog_pq_proof.sql` preserves each listing's public proof across key rotation. Buyers can inspect the key under **License terms**. A mix needs one settlement asset and one checkout contract. Existing v3 recordings retain their original signatures. The normal manifest size limit still applies, including inline evidence. A hybrid grant alone does not satisfy a policy requiring a hybrid edition.

Run `pnpm build`, then `pnpm exec playwright test pq-hybrid.spec.ts` and `pnpm exec vitest run tests/service/pq-checkout.test.ts`. These local checks cover publishing, retry, catalog storage, transaction construction and offline signature checks. They do not broadcast a payment.

## Verified Testnet transactions

Unified checkout [`CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD`](https://stellar.expert/explorer/testnet/contract/CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD) (disposable Testnet accounts, `2026-12-30`):

- **`register_pq_key` (slot 0):** ledger `6521045`, tx [`80aa8124…`](https://stellar.expert/explorer/testnet/tx/80aa8124e3420225f5ce843ce2a253e5ff7b0a7e1fceebd91338aa02f8d28708), fee `302,780` stroops (`ML-DSA-44` key ID `adb878b02ea83c44b88ec2efb97a9f4f97afc22c40bac99e75de9351e4637c67`, `get_pq_key` readback matched all 1,312 bytes).
- **Hybrid `checkout_v4` (2 payouts, `4.0000000 XLM` total):** ledger `6521046`, tx [`e7831cf6…`](https://stellar.expert/explorer/testnet/tx/e7831cf6968a4b5f7e8d1ad86b05d2a829564b8c5688d22793a4ed3d3e4b1cff), fee `99,949` stroops. Slot 0 verifies against on-chain `register_pq_key` (`2 XLM` to `GBZVFXGH…`); slot 1 uses `inline_pq_keys[0]` (key ID `fefdb98e…`) + SEP-53 `wallet_pq_binding_sig` and atomically creates unfunded CAP-73 musician `GBP6D6MV…` (`2 XLM`).
- **Prior `v4-pq` rehearsal (`CC7FIAXY…`):** `register_pq_key` [`7990b5e9…`](https://stellar.expert/explorer/testnet/tx/7990b5e9563a8ac36e1e0e4d8e15607e0b3814b6a36c5b54a4894afce9924a63) (ledger `6441034`) and `checkout_v4` [`d00a65a4…`](https://stellar.expert/explorer/testnet/tx/d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6) (ledger `6441039`).

## Verification

Check the wallet signature, key binding, proof of possession and ML-DSA-44 grant together. The Developers grant vector checks a disposable signature sample. The transactions above verify hybrid grants directly on `CBZMR5ON…`.

## Run the parity checks

- `cargo test --locked --offline -p stemproof-arrangement-checkout test_pq`
- `cargo test --locked --offline -p stemproof-package --test pq_tables`
- `cargo test --locked --offline -p stemproof-verification --test pq`
- `pnpm exec vitest run apps/studio/src/catalog/PqKeyStatus.test.tsx packages/stellar/src/pqTx.test.ts apps/workspace-service/src/pqKeys.test.ts tests/parity/pq.test.ts`
