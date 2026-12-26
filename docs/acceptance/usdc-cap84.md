# USDC Settlement and CAP-84 `W`-Address Treasury Routing Acceptance

## Scope

This report records the live Stellar Testnet deployment and rehearsal for Phase 5 (`stellar-2026-dual-network`, Protocol 30) alongside the pinned local contract and offline verification tests. All activity used a disposable, Friendbot-funded Testnet account and project-controlled test keys. No mainnet funds were used.

## Active Testnet Deployment (SEP-53 for all v4 grants)

| Field | Value |
| --- | --- |
| Network | Stellar Testnet (`Test SDF Network ; September 2015`, protocol 30) |
| Deployment epoch | `testnet-p30-20261226-v4-assets-2` |
| Checkout contract | `CBEBONK465QDO4GXKWB7YEKDW2P7BQFICVIRSUPDLFW4RFWNY7HB4XYP` |
| WASM SHA-256 | `b01ea4f9c650f3d72c2c12eb458e9cf80f2b1c80157262c4e8a49a1e1aebb70b` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Circle Testnet USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (`USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |
| First ledger | `6447763` |
| Upload tx | `61636ae45022b575f4da17948b858fda40d804a05a27259ccad50f75b23a1038` (ledger `6447762`, fee `14617668` stroops) |
| Deploy + `__constructor` tx | `f402651363697b94db98cf35961c28a03a16b052da2c861a86eb283e15fda2bc` (ledger `6447763`, fee `37984` stroops) |

All public `v4` grants on `testnet-p30-20261226-v4-assets-2` (including delegated `CAP-84` `W`-address treasury grants) verify the SEP-53 wallet message `SHA-256("Stellar Signed Message:\nStemProof: publish stem\n" + lowercase_hex(digest))`, so browser wallets can publish `USDC` and `W`-address listings directly without raw-key signing.

## Historical Raw-Digest Replay Deployment (`recovery-only`)

| Field | Value |
| --- | --- |
| Network | Stellar Testnet (`Test SDF Network ; September 2015`, protocol 30) |
| Deployment epoch | `testnet-p30-20261226-v4-assets` |
| Checkout contract | `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` |
| WASM SHA-256 | `7109a8231ed5070991dbc2d21cbd4c78f9a820e54269279be9ec10cc261f97e1` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Circle Testnet USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (`USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |
| First ledger | `6447196` |
| Policy ID (`fixtures/receipts/usdc/policy.json`) | `1f23d0ff3e250b87d4c3a9d91e098c11e489c43ac81e525f648e5b9be5d9e997` |

## Live Testnet Transactions

| Stage | Transaction hash | Ledger | Fee charged (stroops) | Result |
| --- | --- | ---: | ---: | --- |
| WASM upload | `c9c162fcee7eabcfa2bceb10c94f9c7429443ec94137e36a3053d0996388f66e` | `6447195` | `14662160` | Uploaded `7109a823...261f97e1` |
| Contract deploy + `__constructor` | `76e4bab2609a57fe4aede5042085ead7bc77c37657e14dd735db7dab1534cd63` | `6447196` | `37984` | Deployed `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3` with XLM + USDC SAC allowlist |
| USDC trustline + path payment | `d10d3b51ba3f6d9e48ef058d2f1c2fb3d3363f5db7907c2e4a68308345cc329a` | `6447197` | `200` | Added USDC trustline and acquired `0.1` Testnet USDC |
| Atomic 3-item `checkout_v4` (`USDC` + `W`-address) | `9e96296c22f79d90b21483af2fc980a9744909ce56677b54ad54939af83cc028` | `6447218` | `146192` | Paid `10000` base units (`0.001 USDC`) each to routing IDs `70001`, `70002`, and `70003` on contract `CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3`; order digest `7c13ca0b3079cc0eef0c2dfd07a6163973b1dd3850904afcfe6cea56cc3c6f64` |

## Reproducible Fixtures

- `fixtures/receipts/usdc/order.json`: captured Testnet `checkout_v4` purchase payload, envelope XDR, and emitted transfer + `SettledV4` events.
- `fixtures/receipts/usdc/proof.json`: archived ledger checkpoint bundle for ledger `6447218` collected via `exnode`.
- `fixtures/receipts/usdc/policy.json`: `stemproof/policy/2` pinning `allowedAssets` to the Testnet XLM and Circle USDC SACs.

## Verification Summary

| Check | Scope | Evidence |
| --- | --- | --- |
| Contract tests | `Key::AllowedAsset` allowlisting, mixed-asset rejection, `u64::MAX` `CAP-84` routing ID preservation, atomic rollback on failed USDC transfer | `cargo test -p stemproof-arrangement-checkout --lib` (23 passed, local Stellar Asset Contract derived for pinned Testnet USDC) |
| Rust offline verifier | Digest parity, `SettledV4` event check, `ASSET_MISMATCH`, `MUXED_PAYEE_MISMATCH`, `ASSET_NOT_ALLOWED` policy check | `crates/verification/tests/assets.rs` and `crates/verification/tests/settlement.rs` (`certified_v4_asset_and_muxed_transfers`) |
| TypeScript settlement + reconstruction | `checkout` vs `checkout_v4` argument layouts, native XLM fresh `G`-account creation allowed, USDC fresh `G`-account refused, mixed XLM+USDC rejected, canonical `W`-address roundtrip | `packages/stellar/src/reconstruct.test.ts` and `packages/stellar/src/simulate.test.ts` |
| Backend migrations + startup guard | Additive migrations `002`-`006` idempotency and wrong-network refusal on disposable Postgres | `apps/workspace-service/src/index.test.ts` and `apps/workspace-service/src/workspace.integration.test.ts` |
| Studio UI + Verifier | Currency selector, unfunded classic `G`-account warning, `W`-address validation, mixed-currency block, separated dashboard totals/CSVs, `ASSET_*` / `MUXED_PAYEE_*` findings, PDF & SDK `report.d.ts` | `apps/studio/src/catalog/PublishRecording.test.tsx`, `apps/studio/src/dashboard/MusicianDashboard.test.tsx`, `tests/e2e/usdc-muxed.spec.ts` |

## Trust Assumptions and Scope Notes

- Live Testnet receipts above are historical captures from ledger `6447195`-`6447218`, not ongoing mainnet activity.
- `USDC` payouts cannot auto-create unfunded classic `G`-accounts; recipients must hold an account with an authorized USDC trustline before settlement.
- Transaction fees remain denominated in native XLM even when settling license amounts in USDC.
- Browser wallets sign all `v4` public grants (including delegated `CAP-84` `W`-address treasury grants) via SEP-53 `signApproval('publish stem', ...)` on the active `testnet-p30-20261226-v4-assets-2` deployment (`CBEBONK465...`). The prior raw-digest `testnet-p30-20261226-v4-assets` contract (`CD4T5L...`) stays pinned as `recovery-only` solely so `fixtures/receipts/usdc/` continues to replay cleanly.
- The prior four-argument `v4-pq` deployment keeps its own immutable pin and ABI; the active multi-asset deployment runs under `testnet-p30-20261226-v4-assets-2` with generated bindings at `packages/stellar/src/generated/checkout_v4.ts`.
