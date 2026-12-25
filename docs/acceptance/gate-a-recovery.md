# Gate A Acceptance Record: Crash-Safe Payment Recovery (US1 / R1-R7)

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
