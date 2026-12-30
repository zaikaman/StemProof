# USDC and muxed payment verification

Use [the current checkout](../release/deployments.md) and its allowed asset list. Wallets sign public grants using SEP-53. USDC destinations need an authorized trustline and the payer needs native XLM for fees.

## Verified Testnet transaction

- **Tx hash:** [`9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028`](https://stellar.expert/explorer/testnet/tx/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028)
- **Ledger / fee:** `6447218` · `146,192` stroops · `2026-12-26T04:35:50Z`
- **Contract / asset:** `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` (`testnet-p30-20261226-v4-assets`, same `checkout_v4` ABI and Circle Testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` as `CBZMR5ON…`)
- **Payouts:** 3 × `0.0010000 USDC` (`10000` units each) routed via `W`-address muxed IDs `70001`, `70002`, and `70003`.

Note: this historical `v4-assets` transaction is separate from the Spring/Winter XLM and PLONK purchases on `CBZMR5ON…` in [transactions.md](../release/transactions.md).

## Reproduce the test

Open **Developers**, select **USDC treasury** and inspect `ASSET_MATCH` and `MUXED_PAYEE_MATCH`. The full routing ID must be preserved. Compare the report with [the automated browser test](../../tests/e2e/usdc-muxed.spec.ts). A matching base account alone is insufficient.

- `fixtures/receipts/usdc/order.json`: captured Testnet `checkout_v4` purchase payload, envelope XDR, and emitted transfer + `SettledV4` events.
- `fixtures/receipts/usdc/proof.json`: archived ledger checkpoint bundle collected via `exnode`.
- `fixtures/receipts/usdc/policy.json`: `stemproof/policy/2` pinning `allowedAssets` to the Testnet XLM and Circle USDC SACs.
