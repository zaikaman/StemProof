# Gate A Acceptance Record: Crash-Safe Payment Recovery (US1 / R1-R7)

## 27 December 2026 · Phase 11 interruption rehearsal

**Passed on Stellar Testnet.** One operator ran the [recovery script](../../apps/workspace-service/test/recovery.live.mjs) locally on `main` at `17080491719ec9e713f1f1b25b6cf000f2f7e3f9` plus uncommitted Phase 11 changes. The script used fresh Friendbot accounts, disposable PostgreSQL 17 and temporary file storage. The production database was untouched.

| Public record | Value |
| --- | --- |
| Deployment | `testnet-p30-20261227-v4` · `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ` |
| Order | `cf1bc3fa75c88b6aeb18cb4024645782c81e34d177ed0f5e9f33fff908c9e40d` |
| Payer | `GA6LZUMJBC4PA7PPVVPFKIUD3J2243Q52GZCWDPPHQYKFZWKQIIHF3CG` |
| [Transaction on Horizon](https://horizon-testnet.stellar.org/transactions/02d9a403f93bb185de0a22265087cf02329bfcad25c264fb54d750a62b2f0447) | `02d9a403f93bb185de0a22265087cf02329bfcad25c264fb54d750a62b2f0447` |
| Settlement | 11:41:20 UTC · ledger 6469604 · 6 test XLM plus 54,699 stroops in fees |
| Pre-payment policy SHA-256 | `bf2f9e40eb4a2014721e2f2209e3b268890510f812f90f7b5ba54852a7895375` |
| Rendered master audio digest | `26d2a50e93b230656051a74820ff1959ba4bf4e5e8d35a410b8c077dcde9db89` |

The three signed prices matched the certified transfers and the following balance changes in stroops.

| Slot | Musician account | Before | After | Test XLM received |
| --- | --- | ---: | ---: | ---: |
| 0 | `GCZ43G2DJ36JOCLA5MN6NWEYHVITMBE4NA7LSFXBQ7MBSNABJLOOXP5M` | 100,000,000,000 | 100,010,000,000 | 1 |
| 1 | `GBP7MODLCGMJWT5K5P5ZOB2S4ZJMQ45F3R7FFIOSBA3DRXIKWRYXQMQ2` | 100,000,000,000 | 100,020,000,000 | 2 |
| 2 | `GBEIODKAW5TPZKQWOIUTDHLCOMNGWDDOLA56XD3J3N4DBKGBISZ3A7KQ` | 100,000,000,000 | 100,030,000,000 | 3 |

1. The stopped collector returned 503 for readiness and registration. It created zero jobs. The active collector returned 202 and persisted `pending_rpc` before transaction signing. The payer reservation moved from `signing` to `send_started` before the single broadcast.
2. The script interrupted the flow before the catalog recorded a sale. It restarted the collector against the same database. The job advanced through `waiting_archive` and `assembling` to `available` with a 154,545-byte bundle. The sale count was still zero.
3. Recovery without the proof returned 400 and left the catalog empty. Two proof imports and a repeated order submission returned the same transaction and ledger. The intent reached `verified`. There was one sale and one `payment.confirmed` outbox event (`b10949d6-ae04-4f12-8bfe-cf92dde5558b`). This measures local persistence only. No webhook delivery was measured.
4. Each original required buyer authorization (403 without it, 200 with it). The script checked all three source digests before rendering the WAV and signing the edition. The CLI and WASM reports agreed. Offline Chromium verified the WAV with the sidecar, independent brief and pre-payment trust files at ledger 6469604. Omitting the required sidecar prevented a pass.

**Limits.** The interruption used an aborted collector and a skipped catalog call. Live RPC history was still available. The [recovery tests](../../tests/recovery/payment-recovery.test.ts) separately simulate expired RPC for both order formats, missing capture, conflicting evidence and repeated recovery. The [browser tests](../../tests/e2e/payment-recovery.spec.ts) exercise the signing barrier. The temporary delivery was removed with the rehearsal storage. For a public offline reproduction use the [archived Spring files](../release/spring-trace.md).

To repeat with fresh **Testnet** funds, build the candidate first, start Docker and run the following in a dedicated PowerShell session. This creates and funds new accounts and submits one payment. The script resolves the active catalog from the source.

```powershell
$env:STEMPROOF_TEST_WALLET_APPROVED='yes'
$env:STEMPROOF_FRESH_KEYS='confirmed'
node apps/workspace-service/test/recovery.live.mjs "gate-a-$([guid]::NewGuid().ToString('N'))"
```

## 26 December 2026 · Historical Gate A record

**Date**: 2026-12-26
**Branch**: `main`
**Network**: Stellar Testnet (`Test SDF Network ; September 2015`)
**Profile**: `testnet-p30-20261221-v3-2`
**Checkout contract**: `CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7`
**Environment**: Disposable Docker `postgres:17-alpine` cluster (with `002_dual_network_identity.sql` and `003_checkout_intents.sql` applied) and temporary local object storage; root `.env` production database untouched.

---

## Live Testnet Interruption Rehearsal (R7)

Command executed:

```powershell
$env:STEMPROOF_TEST_WALLET_APPROVED='yes'
$env:STEMPROOF_FRESH_KEYS='confirmed'
node apps/workspace-service/test/recovery.live.mjs gate-a-20261226
```

Result: **PASS** (exit code `0`, duration `5m27s`).

### Stopped-Collector No-Send Check

- Aborted collector runtime before signing.
- `GET /v1/receipts/testnet-p30-20261221-v3-2/ready` returned HTTP `503`.
- Confirmed zero transactions signed or broadcast.

### Controlled Accounts and Order Binding

- Payer: `GBVAPCI6QZYLNDAWOOPBGTIPERNONBVOITEXPOO4BCBGCXZFJGUP4ZI4` (fresh Friendbot-funded Testnet account)
- Order ID: `6e89afbebd8d37dae58b661a3e064643193474d5fe64028e4d1860a779d9b3d5`
- Order digest: `60dbe89186ea6722f6859008fb01eed2936dcba651ca700404e06a514c1c97d7`
- Transaction hash (live Testnet): `7086dafa49d03f5af42dd6dc0050e190565d97064e824f4b2358baea07ad3ffd`
- Settled ledger: `6440277`
- Fee charged: `51976` stroops (`0.0051976 XLM`)

### Reconciled Musician Payout Deltas

| Slot | Payee | Price (stroops) | Before | After | Delta |
| --- | --- | --- | --- | --- | --- |
| 0 | `GDCE2CO5TMVIEBALTVDLG4Q6J7SNTRN6RGTFXZYLDS7JXTZZZP7IECHQ` | `10000000` | `100000000000` | `100010000000` | `10000000` |
| 1 | `GB5XJSIOXN4YZ6VDRHGT2TRXC7I34XQO4TJAMAPTEH6GZ5QM4J6PSIAJ` | `20000000` | `100000000000` | `100020000000` | `20000000` |
| 2 | `GBSAIZ4JTELOCTFQWDLATPAMIBOWUCSMFMIGRK6GEWQBA6F4MD6TBZMU` | `30000000` | `100000000000` | `100030000000` | `30000000` |

### Collector Restart and Proof Recovery

- Pre-send registration returned HTTP `202` (`pending_rpc`) before signing.
- Collector was aborted and restarted against the same disposable PostgreSQL database after broadcast while `license_orders` remained empty.
- Job transitions: `pending_rpc -> waiting_archive@6440277 -> assembling@6440277 -> waiting_archive@6440277 -> assembling@6440277 -> available@6440277`.
- Published archive bundle size: `172373` bytes.
- Proof-only recovery (`POST /api/v2/orders/recover` twice, followed by `POST /api/v2/orders`) returned `{ txHash, ledger: 6440277 }` every time.
- Final `license_orders` row count: `1`.
- Final `webhook_outbox` row count: `1` (`payment.confirmed`, id `8e2ad780-f1d5-4eb8-8b33-123683c0f364`, schema `stemproof/event/1`, `totalStroops: "60000000"`).

### Original Access Controls

| Stem ID | Unauthenticated `POST` | Buyer SEP-53 v2 `POST` | Source Digest |
| --- | --- | --- | --- |
| `f69dd955-544c-4db4-a4b7-bddc587de131` | `403` | `200` | `054e87c48b736805380d972cfa65862b1c47d68dc57bd5afbefb60ba1238fe73` |
| `c0f7ccba-d499-4af7-a4b1-dccc4dd2cdc7` | `403` | `200` | `a7f0009fffe272fe03c07895982650c1d7ccd5c3c50855fb82009e530136696f` |
| `b86b0185-116e-4631-8adf-42ba882cf2f8` | `403` | `200` | `f38b942da1e6a37685c2f99c908bd79088d6c4a0e3942a61ef1b84805bfe58f7` |

### Offline Verification Parity

- `verifyPublicSettlement` (WASM): ledger `6440277`.
- `verifyArrangement` (WASM, full rendered master WAV + `.stpf` sidecar + `brief.json` + policy + validators): ledger `6440277`.

---

## Deterministic Test Verification (Phase 3)

- `cargo test -p stemproof-verification --locked --offline --test settlement`: `6 passed` (includes Stellar Core `-1s`/`0s`/`+1s` time-bound equality and fee-bump wrapper checks).
- `pnpm exec vitest run packages/stellar/src/lookup.test.ts packages/stellar/src/simulate.test.ts`: `9 passed` (includes fee-bump lookup, paginated `recoverHash`, and distinct `broadcast` outcomes).
- `tests/recovery/payment-recovery.test.ts`, `apps/studio/src/catalog/MixLicenseOrders.test.tsx`, `apps/studio/src/catalog/submitCheckout.test.ts`: `all passed` (includes `checkout_intents` lock, monotonic transition enforcement, conflict handling, and `assertPaymentAttempt` fee-bump matching).
- `pnpm exec tsc --noEmit` and `pnpm -r run typecheck`: `passed` (0 errors).

### Additional CI Fixes Verified

- `apps/receipt-service/Dockerfile.dockerignore`: allowlisted `packages/stellar/src/identity.ts` and `packages/stellar/src/deployment.ts`; `scripts/smoke-collector.ps1` passed startup and restart health checks with egress disabled.
- `apps/workspace-service/src/catalogSeeds.ts` and `apps/workspace-service/test/pg-harness.ts`: applied additive migrations `002_dual_network_identity.sql` and `003_checkout_intents.sql` so `action_nonces` has the SEP-53 v2 columns (`origin`, `network_id`, `deployment_epoch`, `payload_digest`).
- `apps/studio/src/catalog/arrangement.ts`: passed resolved `deployment` (instead of `net`) when calling `authorize` during historical `v3-1` original downloads.
- Updated SEP-53 v2 (`challengeText`, `payloadDigest`) and `POST /original` / `POST /reviews/list` expectations across `apps/workspace-service/test/studioSync.test.ts`, `apps/workspace-service/src/workspace.test.ts`, `apps/studio/src/workspace/cloudFiles.test.ts`, `tests/setup/deliveryReplay.ts`, and `tests/service/*.test.ts`.
- `vitest --project service`: `18/18` files passed (`59/59` tests).
- `playwright` (previously failing 6 specs): `11/11` passed after `pnpm build`.
- Standalone native CLI `dist/stemproof.exe` check against the live `gate-a-20261226` bundle was not run separately because `recovery.live.mjs` deletes its temp storage on exit; WASM `verifyPublicSettlement` and `verifyArrangement` passed directly on the live bundle and rendered WAV.
