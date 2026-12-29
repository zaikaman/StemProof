# CAP-87 hybrid post-quantum grants

## Studio Publish and Buy

New public recordings use the musician's active local ML-DSA-44 key when one exists. Unlock it under **Rights & terms**. The wallet signs the key binding and the grant for the [active checkout](../release/deployments.md). Both XLM and USDC use its eight-argument `checkout_v4`. Studio sends the public key inline when required. The passphrase and private key stay on the musician's device.

The catalog migration `012_catalog_pq_proof.sql` preserves each listing's public proof across key rotation. Buyers can inspect the key under **License terms**. A mix needs one settlement asset and one checkout contract. Existing v3 recordings retain their original signatures. The normal manifest size limit still applies, including inline evidence. A hybrid grant alone does not satisfy a policy requiring a hybrid edition.

Run `pnpm build`, then `pnpm exec playwright test pq-hybrid.spec.ts` and `pnpm exec vitest run tests/service/pq-checkout.test.ts`. These local checks cover publishing, retry, catalog storage, transaction construction and offline signature checks. They do not broadcast a payment. The historical transactions below cover the separate registry deployment.

## Verification

Check the wallet signature, key binding, proof of possession and ML-DSA-44 grant together. The Developers grant vector checks a disposable signature sample. The [current payments](../release/transactions.md) demonstrate the public and PLONK settlement modes. Do not describe them as a separate registry deployment.

## Automated Parity Checks Verified

- `cargo test --locked --offline -p stemproof-arrangement-checkout test_pq`
- `cargo test --locked --offline -p stemproof-package --test pq_tables`
- `cargo test --locked --offline -p stemproof-verification --test pq`
- `pnpm exec vitest run apps/studio/src/catalog/PqKeyStatus.test.tsx packages/stellar/src/pqTx.test.ts apps/workspace-service/src/pqKeys.test.ts tests/parity/pq.test.ts`
