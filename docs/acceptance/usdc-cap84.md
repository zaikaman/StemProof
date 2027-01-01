# USDC and muxed payment verification

Use [the current checkout](../release/deployments.md) and its allowed asset list. Wallets sign public grants using SEP-53. USDC destinations need an authorized trustline and the payer needs native XLM for fees.

## Verified Testnet transaction

- **Tx hash:** [`afc736a5f405600aadeb10da964f67bf7d93253300adc269c8f3ed6f778e932d`](https://stellar.expert/explorer/testnet/tx/afc736a5f405600aadeb10da964f67bf7d93253300adc269c8f3ed6f778e932d)
- **Ledger / fee:** `6556712` · `313,093` stroops · `2027-01-01T12:40:23Z`
- **Contract / asset:** `CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD` (`testnet-p30-20261231-plonk`, Circle Testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, SEP-53 signed standing grants)
- **Payouts:** 3 × `0.0010000 USDC` (`10000` units each) routed via `W`-address muxed IDs `70001`, `70002`, and `70003`.
- **Prior historical `v4-assets` rehearsal:** ledger `6447218`, fee `146,192` stroops (`2026-12-26T04:35:50Z`), tx [`9e96296c…`](https://stellar.expert/explorer/testnet/tx/9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028) on `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3`.

## Reproduce the test

Open **Developers**, select **USDC treasury** and inspect `ASSET_MATCH` and `MUXED_PAYEE_MATCH`. The full routing ID must be preserved. Compare the report with [the automated browser test](../../tests/e2e/usdc-muxed.spec.ts). A matching base account alone is insufficient.

- `fixtures/receipts/usdc/order.json`: captured Testnet `checkout_v4` purchase payload, envelope XDR, and emitted transfer + `SettledV4` events.
- `fixtures/receipts/usdc/proof.json`: archived ledger checkpoint bundle collected via `exnode`.
- `fixtures/receipts/usdc/policy.json`: `stemproof/policy/2` pinning `allowedAssets` to the Testnet XLM and Circle USDC SACs.
