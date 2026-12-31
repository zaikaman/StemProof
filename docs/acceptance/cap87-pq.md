# CAP-87 hybrid post-quantum grants

## Studio Publish and Buy

New public recordings use the musician's active local ML-DSA-44 key when one exists. Unlock it under **Rights & terms**. The wallet signs the key binding and the grant for the [active checkout](../release/deployments.md). Both XLM and USDC use its eight-argument `checkout_v4`. Studio sends the public key inline when required. The passphrase and private key stay on the musician's device.

The catalog migration `012_catalog_pq_proof.sql` preserves each listing's public proof across key rotation. Buyers can inspect the key under **License terms**. A mix needs one settlement asset and one checkout contract. Existing v3 recordings retain their original signatures. The normal manifest size limit still applies, including inline evidence. A hybrid grant alone does not satisfy a policy requiring a hybrid edition.

Run `pnpm build`, then `pnpm exec playwright test pq-hybrid.spec.ts` and `pnpm exec vitest run tests/service/pq-checkout.test.ts`. These local checks cover publishing, retry, catalog storage, transaction construction and offline signature checks. They do not broadcast a payment.

## Verified Testnet transactions

Unified checkout [`CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD`](https://stellar.expert/explorer/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD) (disposable Testnet accounts, `2026-12-31`):

- **`register_pq_key` (slot 0):** ledger `6536699`, tx [`a79c305a…`](https://stellar.expert/explorer/testnet/tx/a79c305af853552c864b41fec0c4543ea73819502caa12f1fa32cad1f0584232), fee `325,385` stroops (`ML-DSA-44` key ID `0294d479f6417929781c823b95c5d8fca637e718f6fe88204e9c1cf3f3f6c101`, `get_pq_key` readback matched all 1,312 bytes).
- **Hybrid `checkout_v4` (2 payouts, `4.0000000 XLM` total):** ledger `6536700`, tx [`3bea1880…`](https://stellar.expert/explorer/testnet/tx/3bea188065701fe4a6d5f06f4b445ce48429bdc239750115f023234506d72e08), fee `104,676` stroops. Slot 0 verifies against on-chain `register_pq_key` (`2 XLM` to `GBE2ZZIA…`); slot 1 uses `inline_pq_keys[0]` (key ID `d064ae25…`) + SEP-53 `wallet_pq_binding_sig` and atomically creates unfunded CAP-73 musician `GDSH3Q5N…` (`2 XLM`).
- **Prior `v4-pq` rehearsal (`CC7FIAXY…`):** `register_pq_key` [`7990b5e9…`](https://stellar.expert/explorer/testnet/tx/7990b5e9563a8ac36e1e0e4d8e15607e0b3814b6a36c5b54a4894afce9924a63) (ledger `6441034`) and `checkout_v4` [`d00a65a4…`](https://stellar.expert/explorer/testnet/tx/d00a65a4bcb661664cffe399ef580cac78c4b17ff4c845b4ec7f962dbfd699d6) (ledger `6441039`).

## Verification

Check the wallet signature, key binding, proof of possession and ML-DSA-44 grant together. The Developers grant vector checks a disposable signature sample. The transactions above verify hybrid grants directly on `CC4NM2E7…`.

## Run the parity checks

- `cargo test --locked --offline -p stemproof-arrangement-checkout test_pq`
- `cargo test --locked --offline -p stemproof-package --test pq_tables`
- `cargo test --locked --offline -p stemproof-verification --test pq`
- `pnpm exec vitest run apps/studio/src/catalog/PqKeyStatus.test.tsx packages/stellar/src/pqTx.test.ts apps/workspace-service/src/pqKeys.test.ts tests/parity/pq.test.ts`
