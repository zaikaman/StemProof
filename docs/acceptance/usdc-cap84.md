# USDC and muxed payment verification

Use [the current checkout](../release/deployments.md) and its allowed asset list. Wallets sign public grants using SEP-53. USDC destinations need an authorized trustline and the payer needs native XLM for fees.

The SDK treasury vector is a separate regression test. The [submission payments](../release/transactions.md) cover public XLM and confidential purchases. Do not use them as evidence of a USDC transfer.

## Reproduce the test

Open **Developers**, select **USDC treasury** and inspect `ASSET_MATCH` and `MUXED_PAYEE_MATCH`. The full routing ID must be preserved. Compare the report with [the automated browser test](../../tests/e2e/usdc-muxed.spec.ts). A matching base account alone is insufficient.

- `fixtures/receipts/usdc/order.json`: captured Testnet `checkout_v4` purchase payload, envelope XDR, and emitted transfer + `SettledV4` events.
- `fixtures/receipts/usdc/proof.json`: archived ledger checkpoint bundle collected via `exnode`.
- `fixtures/receipts/usdc/policy.json`: `stemproof/policy/2` pinning `allowedAssets` to the Testnet XLM and Circle USDC SACs.
