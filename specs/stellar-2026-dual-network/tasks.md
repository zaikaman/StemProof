# Tasks: StemProof 2026 on Stellar Testnet

**Input**: Design documents from `specs/stellar-2026-dual-network/`
**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [checkout-v4.md](contracts/checkout-v4.md), [dual-network-api.md](contracts/dual-network-api.md), [offline-evidence-v4.md](contracts/offline-evidence-v4.md), [quickstart.md](quickstart.md)
**Release scope**. Use the existing Testnet deployment. All payments use test assets with no cash value. No asset purchases or additional hosted environments are required.

**Evidence standard**. Check each feature against its supported Testnet deployment. Identify live transactions, historical replays and local tests separately. Record gaps without treating a historical result as a new run.

**Tests**: Deterministic CI tests MUST contain zero skipped required cases, zero live secrets, and MUST NOT touch the production database referenced in `.env`.

**Order**. Preserve payment recovery (US1), check the eight Testnet capabilities (US3–US9), rehearse delivery and offline verification (US2), then finish the release checks.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Parallelizable (different files, no dependency on incomplete tasks)
- **[Story]**: User story label (`[US1]` through `[US9]`; omitted on Setup, Foundational, and Polish phases)
- Every task cites exact repository file paths (new files marked `(new)`)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Verify pinned toolchain, offline caches, isolated disposable test harnesses, and migration scaffolding without modifying production `.env` data.

- [X] T001 Verify pinned Rust 1.93.0, `wasm32v1-none`, `wasm32-unknown-unknown`, Stellar CLI 30.0.1, `wasm-bindgen` 0.2.130, Node 24, and pnpm 10.22.0 via `scripts/check-tools.ps1`
- [X] T002 [P] Confirm `cargo fetch --locked`, `pnpm install --frozen-lockfile`, and existing `fixtures/index.json` baseline checksums via `scripts/check-fixtures.ps1`
- [X] T003 [P] Extend `apps/workspace-service/test/pg-harness.ts` to bootstrap isolated disposable PostgreSQL 17 clusters for identity checks with separate migration and least-privilege runtime principals (live PG 17 smoke test confirmed via Docker in `T027`)
- [X] T004 [P] Create additive SQL migration runner separating schema execution from seed scripts in `apps/workspace-service/src/migrations/runner.ts`
- [X] T005 [P] Record baseline `1, 2, 3, 4, 8, 16` license resource measurements into `dist/quality/checkout-costs.json` via `scripts/checkout-costs.mjs`
- [X] T006 [P] Add workspace placeholder entries for `contracts/smart-account` and `circuits/private-terms` documentation check in `Cargo.toml`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core network identity, DB/R2 environment guards, separated migrations vs Testnet seeds, per-network fee policies, and scoped SEP-53 v2 auth challenges that block user story work.

- [X] T007 Separate schema creation from Testnet seed routines in `apps/workspace-service/src/catalogSeeds.ts`, `apps/workspace-service/src/index.ts`, and `apps/workspace-service/src/workspace.ts` so schema setup does not insert demo audio, biographies or fixtures
- [X] T008 Add read-only `environment_identity` table and additive deployment columns (`network_id`, `deployment_epoch`, `settlement_asset`, `payee_kind`, `payee_mux_id`, `pq_key_id`, `trust_snapshots`) in `apps/workspace-service/src/migrations/002_dual_network_identity.sql`
- [X] T009 [P] Add environment identity verification checks before migrations, seeds, pruning, job claims, or webhook dispatch in `apps/workspace-service/src/config.ts`, `apps/workspace-service/check-env.mjs`, and `apps/workspace-service/src/r2.ts`
- [X] T010 Unify browser-safe immutable network and deployment identity registry (`testnet-p30-20261218-v2-1`, `testnet-p30-20261219-v3-1`, `testnet-p30-20261221-v3-2`) with exact epoch resolution and cross-checked Testnet network ID and native SAC in `packages/stellar/src/identity.ts`, `packages/stellar/src/deployment.ts`, `packages/stellar/src/network.ts`, `packages/stellar/src/types.ts`, and `packages/stellar/src/index.ts` (committed in `0758a33`)
- [X] T011 [P] Replace global `cachedServer` with per-network/endpoint/revision cached RPC transports with independent health checks, rate budgets, circuit breakers, zero redirects, and zero auto-retries in `packages/stellar/src/network.ts` and `packages/stellar/src/networkUrls.test.ts` (committed in `0758a33`)
- [X] T012 [P] Replace fixed `100` stroop inclusion bid (`simulate.ts`) and implicit `10_000_000` ceiling (`inspect.ts`) with documented per-network fee policy enforcement in `packages/stellar/src/feePolicy.ts`, `packages/stellar/src/build.ts`, `packages/stellar/src/simulate.ts`, and `packages/stellar/src/inspect.ts`
- [X] T013 [P] Version off-chain SEP-53 v2 auth challenge encoder (`origin`, `network`, `epoch`, `wallet`, `action`, `resource`, `payload`, `nonceId`, `nonce`, `expiresAt`) with atomic single-use SQL consumption in `apps/workspace-service/src/authNonce.ts` and `apps/workspace-service/src/migrations/002_dual_network_identity.sql`
- [X] T014 Update independent client challenge reconstruction and move signature-bearing buyer original/list requests out of URL query strings into bounded POST bodies or headers in `apps/studio/src/catalog/api.ts`, `apps/studio/src/workspace/cloudFiles.ts`, and `apps/workspace-service/src/catalog.ts`
- [X] T015 [P] Add unit tests verifying network ID/SAC vectors in TS and Rust, unrecognized profile refusal, per-network fee ceiling enforcement, and SEP-53 v2 replay/origin-mismatch rejection in `packages/stellar/src/transaction.test.ts` and `apps/workspace-service/src/workspace.test.ts`
- [X] T016 Add additive checkout storage (`checkout_intents`) with unique active-payer partial index in `apps/workspace-service/src/migrations/003_checkout_intents.sql`. Apply `005_intent_lock.sql` on existing and fresh databases to keep `rpc_observed` locked until verification.

**Checkpoint**: Unified identity registry, environment guards, separated migrations/seeds, fee policy, and SEP-53 v2 auth ready.

---

## Phase 3: User Story 1 - Crash-Safe Payment Recovery and Pre-Send Durability (Priority: P1) · MVP / Gate A

**Goal**: Preserve durable Testnet payment recovery so closing the browser after broadcast and losing recent RPC history still recovers both multitrack and 3-slot purchases exactly once without double charging.

**Independent Test**: Run `scripts/test.ps1 -Suite service`, `scripts/test.ps1 -Suite signing`, and `scripts/test-testnet.ps1`; confirm zero sends when collector is stopped and single send/sale/webhook/exit-0 offline proof after interruption.

### Tests for User Story 1

- [X] T017 [P] [US1] Reproduce current registration gap (R1) and verify post-fix recovery across empty catalog, expired RPC history, restarted collector, and restored journal in `tests/recovery/payment-recovery.test.ts` and `tests/e2e/payment-recovery.spec.ts` (committed in `c364deb`)
- [X] T018 [P] [US1] Complete recovery negative tests for fee-bump wrapped tx reconciliation and Stellar Core time-bound equality (`-1s`, `0s`, `+1s`) in `tests/recovery/payment-recovery.test.ts`, `crates/verification/tests/settlement.rs`, `packages/stellar/src/lookup.test.ts`, and `packages/stellar/src/simulate.test.ts`

### Implementation for User Story 1

- [X] T019 [US1] Implement shared durable pre-send submission coordinator (R2) with `GET /v1/receipts/{profile}/ready`, register rate limit, and idempotent `PUT /v1/receipts/{profile}/{hash}` in `apps/studio/src/catalog/submitCheckout.ts`, `apps/studio/src/catalog/submitCheckout.test.ts`, `apps/studio/src/catalog/arrangement.ts`, `apps/studio/src/catalog/payment.ts`, and `apps/receipt-service/src/api.ts` (committed in `c364deb`)
- [X] T020 [US1] Close server-side crash windows (R3). Both Studio checkout flows call `checkoutIntent.ts` after collector registration, acquire the payer lock before signing and persist `send_started` before broadcast. Authenticate `POST /api/v2/intents/list` and its v3 alias with a single-use, payer-scoped SEP-53 proof. Only verified settlement or conclusive marker evidence may release a signing lock. Test duplicate reservations, replay, conflicting submissions, provisional RPC observations and expiry equality in `tests/recovery/payment-recovery.test.ts`.
- [X] T021 [P] [US1] Expose bounded settlement-only WASM recovery entry `verifyPublicSettlement` in `crates/wasm/src/studio.rs`, `apps/studio/src/receipts/verify.ts`, and `tests/parity/wasm-exports.test.ts` (committed in `c364deb`, cleaned up in `acbf5ca`)
- [X] T022 [US1] Remove circular live-lookup dependency (R4) with hosted-bundle fallback in `POST /api/v2/orders` and bounded multipart `POST /api/v2/orders/recover` (aliased at `/api/v3/history/orders/recover`) in `apps/workspace-service/src/catalog.ts` and `apps/workspace-service/src/hostedReceipts.ts` (committed in `c364deb`)
- [X] T023 [US1] Enforce idempotent order writes (R5) with `license_orders_tx_hash_uidx`, conflict rejection, single outbox insert, and unlisted-stem delivery survival in `apps/workspace-service/src/marketplace-schema.sql`, `apps/workspace-service/src/catalogRepository.ts`, and `apps/workspace-service/src/webhooks.ts` (committed in `c364deb`)
- [X] T024 [P] [US1] Align Stellar Core time-bound equality checks (`min_time <= close_time <= max_time`) and distinct RPC send outcomes across `packages/stellar/src/build.ts`, `packages/stellar/src/marker.ts`, `packages/stellar/src/simulate.ts`, `packages/stellar/src/lookup.ts`, and `crates/verification/src/envelope.rs`
- [X] T025 [P] [US1] Implement paginated marker-ledger `recoverHash` lookup and explicit fee-bump wrapper parsing in `packages/stellar/src/recoverHash.ts`, `packages/stellar/src/reconstruct.ts`, `apps/receipt-service/src/capture.ts`, and `crates/verification/src/envelope.rs`
- [X] T026 [US1] Update recovery UI (R6) to display bounded wait, order lock reference, irrecoverable-input honesty, and resume flow in `apps/studio/src/catalog/PurchaseRecovery.tsx`, `apps/studio/src/catalog/Orders.tsx`, and `apps/studio/src/catalog/orderHistory.ts`
- [X] T027 [US1] Execute live Testnet interruption and stopped-collector no-send rehearsal (R7) via `apps/workspace-service/test/recovery.live.mjs` (Docker `postgres:17-alpine`, tx `7086dafa49d03f5af42dd6dc0050e190565d97064e824f4b2358baea07ad3ffd`, ledger `6440277`), recorded in `docs/acceptance/gate-a-recovery.md`

**Checkpoint (Gate A)**: T027 records the original Testnet rehearsal. The updated server lock and history checks use disposable local databases. Repeat the interruption rehearsal before claiming live coverage of the updated flow.

---

## Phase 4: User Story 3 - Quantum-Resistant Long-Lived Grants and Editions (CAP-87) (Priority: P1)

**Goal**: Deliver end-to-end Hybrid `Ed25519 + ML-DSA-44` signing, on-chain registration, inline fallback for unfunded `CAP-0073` musicians, encrypted backup/restore, interactive Studio management UI, actual hybrid signature wiring in publish/permission/edition/checkout flows, CLI/WASM/SDK parity, and live Testnet verification.

**Independent Test**: Open Studio's PQ key dialog, generate an ML-DSA-44 key in WASM, encrypt with passphrase, bind via SEP-53 + ML-DSA-44 PoP, save to `/api/v4/pq-keys`, execute `register_pq_key` on `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K` with `get_pq_key` readback, export/import `.stemproof-pq` backup, run in-dialog `PQ_MATCH` vs cross-context rejection self-test, publish a hybrid grant, sign a hybrid edition, complete a `checkout_v4` order, and verify offline via CLI, browser verifier, and SDK.

### Completed Core & Deployment (`US3`)

- [X] T028 [P] [US3] Add contract tests for `register_pq_key` PoP verification, key rotation immutability, wrong-owner rejection, hybrid grant verification, deduplicated `inline_pq_keys` fallback, and cross-context rejection in `contracts/arrangement/src/test_pq.rs`
- [X] T029 [P] [US3] Add offline parity and tampering tests for `PQKG`/`PQSG` binary parsing, `limits::RECORD` (`128 KiB`) enforcement, `PQ_MATCH`, `PQ_MISMATCH`, `PQ_KEY_UNBOUND`, `PQ_KEY_MISSING`, and edition PQ signatures in `crates/package/tests/pq_tables.rs`, `crates/verification/tests/pq.rs`, and `tests/parity/pq.test.ts`. Compare full CLI and WASM reports for required-but-missing evidence and truncated tables in `tests/parity/review.test.ts`.
- [X] T030 [US3] Implement `register_pq_key`, `get_pq_key`, `Key::PqKey(owner, sha256(pk))`, `checkout_v4`, deduplicated `inline_pq_keys: Vec<BytesN<1312>>` fallback, SEP-53 wallet binding check, and FIPS 204 context-separated `ml_dsa_44_verify` in `contracts/arrangement/src/pq_registry.rs`, `contracts/arrangement/src/hash.rs`, `contracts/arrangement/src/validate.rs`, `contracts/arrangement/src/lib.rs`, and `contracts/arrangement/src/types_v4.rs`
- [X] T031 [P] [US3] Add `ml-dsa = "0.1.3"` to `crates/package/Cargo.toml` and `crates/verification/Cargo.toml`, implement bounded binary `PQKG`/`PQSG` table codecs and manifest digest pointers in `crates/package/src/pq_tables.rs`, `crates/package/src/limits.rs`, `crates/package/src/manifest.rs`, and `crates/package/src/signatures.rs`, and regenerate `packages/protocolLimits.ts` via `scripts/protocol-limits.mjs`
- [X] T032 [US3] Implement hybrid `Ed25519 + ML-DSA-44` grant and edition verification with `StemProof/v4/*` contexts in `crates/verification/src/pq.rs`, `crates/verification/src/backup.rs`, `crates/verification/src/review.rs`, and `crates/verification/src/multitrack.rs`. Decode bounded trailing `PQKG` and `PQSG` sections, enforce `pqPolicy`, and check key references against the signed grant and edition digests.
- [X] T033 [P] [US3] Compile `ml-dsa = "0.1.3"` into browser WASM exporting `pqKeyFromSeed`, `pqKeyId`, `pqPopMessage`, `pqWalletBindMessage`, `pqSign`, and `pqVerify` in `crates/wasm/Cargo.toml`, `crates/wasm/src/pq.rs`, and `crates/wasm/src/lib.rs`
- [X] T034 [P] [US3] Add AES-256-GCM + PBKDF2 (310,000 iterations) encrypted browser PQ keystore (`pqKeys` Dexie v4 store), backup pack/unpack helpers (`createPqKeyBackupFile`, `importPqKeyBackupFile`), and SEP-53 wallet binding helpers in `packages/stellar/src/pqKeys.ts`, `apps/studio/src/orders/db.ts`, and `apps/studio/src/workspace/recoveryExport.ts`
- [X] T035 [P] [US3] Add `pq_key_bindings` migration and `/api/v4/pq-keys` routes verifying both wallet binding cert and ML-DSA-44 PoP server-side in `apps/workspace-service/src/migrations/004_pq_keys_and_assets.sql` and `apps/workspace-service/src/pqKeys.ts`
- [X] T036 [US3] Add read-only `PqKeyBadge` component in `apps/studio/src/catalog/PqKeyStatus.tsx` and render status badge on `PublishRecording.tsx`, `Permissions.tsx`, `EditionPanel.tsx`, and `LicenseScreen.tsx`
- [X] T037 [P] [US3] Surface `PQ_MATCH` / `PQ_MISMATCH` / `PQ_KEY_UNBOUND` / `PQ_KEY_MISSING`, `pqAlgorithm`, and `pqKeyIds` across `apps/verifier/src/Findings.tsx`, `apps/verifier/src/report/model.ts`, `apps/verifier/src/Developers.tsx`, and `sdk/report.d.ts`
- [X] T038 [US3] Extend `scripts/checkout-costs.mjs` with `1, 2, 3, 4, 8, 16` license gates for registry-backed (~62.6 KB) and worst-case all-inline (~83.6 KB) hybrid checkouts; build and deploy `v4-pq` Testnet contract `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K` (ledger `6440619`, recorded in `fixtures/trust/v4-pq-deployment.json`)

### Remaining Enrollment, Client Builders, Interactive UI, Wiring & E2E (`US3`)

- [X] T039 [US3] Enroll `testnet-p30-20261226-v4-pq` (`CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K`, WASM hash `64872179b7aec3ba3eb22dd1a23eadd9caff2d314c02d7f018b34ea199d33f00`, ledger `6440619`) into `DEPLOYMENTS` in `packages/stellar/src/deployment.ts`, update `apps/receipt-service/src/config.ts` (dynamic via `DEPLOYMENTS`), and fix `apps/workspace-service/src/workspace.ts` so `/api/v4/auth/nonce` and `/api/v4/pq-keys` share the `ARRANGEMENT_V4_PQ` scope. Apply migration `004` in `ensureCatalogSchema`.
- [X] T040 [P] [US3] Add idempotent `PATCH /api/v4/pq-keys/:pqKeyId/registration` (verifying on-chain `get_pq_key` readback before setting `registered_on_chain = true`) and GET single-key lookup in `apps/workspace-service/src/pqKeys.ts` plus unit tests in `apps/workspace-service/src/pqKeys.test.ts`
- [X] T041 [P] [US3] Implement Soroban client transaction builders and readback helpers (`buildRegisterPqKeyTx`, `submitRegisterPqKey`, `readOnChainPqKey` via `get_pq_key`, `encodeCheckoutV4` with `StandingItemV4` + deduplicated `inline_pq_keys`) in `packages/stellar/src/pqTx.ts` (plus `signContractTx` in `wallet.ts`/`sessionWallet.ts` and unit tests in `packages/stellar/src/pqTx.test.ts`)
- [X] T042 [US3] Build interactive `PqKeyDialog` inside `apps/studio/src/catalog/PqKeyStatus.tsx` (clickable `PqKeyBadge` trigger + modal using `@stemproof/ui` `ActionDialog` and `pq-key.css`) with WASM keygen, AES-256-GCM passphrase encryption into Dexie `pqKeys`, SEP-53 binding + ML-DSA-44 PoP save to `/api/v4/pq-keys`, fee estimate, on-chain `register_pq_key` + `get_pq_key` readback, and clear inline-fallback error states
- [X] T043 [US3] Add key rotation (immutable history list), passphrase-protected encrypted backup export/import calling `createPqKeyBackupFile` / `importPqKeyBackupFile`, and in-dialog Sign & Verify self-test (`PQ_MATCH` vs cross-context rejection and tampered byte rejection) inside `apps/studio/src/catalog/PqKeyStatus.tsx`
- [X] T044 [US3] Add `apps/studio/src/catalog/pqSigning.ts` (`signWithActivePqKey`, `pqBindDigestHex`, `getActivePqKey`) and wire interactive `<PqKeyBadge />` management dialog across `PublishRecording.tsx`, `Permissions.tsx`, `EditionPanel.tsx`, and `LicenseScreen.tsx` (note: catalog listing/checkout stays on active v3.2 epoch `CB3FU4...` until v4 catalog cutover; `checkout_v4` is verified live on `CC7FIA...`)
- [X] T045 [P] [US3] Update `apps/verifier/src/report/pdf.ts` (page-1 PQ summary + `model.ts` findings) and native CLI `crates/cli/src/verify.rs` (`PQ algorithm` / `PQ key IDs` summary output)
- [X] T046 [P] [US3] Add unit tests covering SEP-53 binding parity, keygen/rotation, encryption/wrong-passphrase rejection, and self-test contexts in `apps/studio/src/catalog/PqKeyStatus.test.tsx`
- [X] T047 [US3] Add Playwright E2E spec opening `PqKeyDialog` from Studio Publish badge and verifying controls, WASM exports and a persisted v4 session-wallet binding through the mounted workspace routes in `tests/e2e/pq-hybrid.spec.ts`
- [X] T048 [US3] Execute live Testnet `v4-pq` rehearsal (`register_pq_key` x2 + `get_pq_key` readback + mixed `checkout_v4` tx `d00a65a4...` creating unfunded CAP-0073 musician with `2.0000000 XLM`) recorded in `docs/acceptance/cap87-pq.md`
- [X] T049 [US3] Rebuild bindings via `scripts/build-bindings.ps1` and verify `pnpm typecheck`, `pnpm lint`, `cargo fmt --all -- --check`, `cargo clippy --locked --offline --workspace --all-targets -- -D warnings`, and CAP-87 unit/parity tests pass with zero skipped tests

**Checkpoint**: The browser test exercises v4 key binding, rotation, self-test and backup. Offline reviews check supplied hybrid evidence. T048 records a separate Testnet contract rehearsal. Studio catalog checkout remains on v3.2 pending v4 settlement decoding, catalog cutover and evidence propagation in T051, T057 and T063.

---

## Phase 5: User Story 4 - Stablecoin Licensing Settlement (USDC) and CAP-84 `W`-Address Treasury Routing (Priority: P1)

**Goal**: Enable allowlisted single-asset-per-order settlement in USDC SAC alongside native XLM (keeping `CAP-0073` fresh `G`-account creation native-XLM only) and Protocol 30 `CAP-84` muxed contract `W`-address treasury payouts for labels/publishers/PROs on Testnet, wire shared v4 plumbing (`migrations/runner.ts`, `reconstruct.ts`, `envelope.rs`, `build-contract.ps1`, `catalog.ts`, `.sporder`/`.spmix` recovery), and deliver full interactive UI across Publish, Checkout, Dashboard, and Verifier.

**Independent Test**: Publish recordings priced in USDC (including one `W`-address label treasury destination with mux ID), confirm absent classic `G`-account USDC payout fails in preflight, execute atomic USDC checkout, inspect `MusicianDashboard` per-currency totals and mux ID breakdown, and confirm `ASSET_MATCH` + `MUXED_PAYEE_MATCH` + `payeeMuxId` match across CLI, browser verifier, PDF, and SDK.

### Cross-Epoch v4 Plumbing & Tests (`US4`)

- [X] T050 [P] [US4] Wire `apps/workspace-service/src/migrations/runner.ts` (`002`-`006` additive migrations) into `apps/workspace-service/src/index.ts` startup (and explicit pre-start deploy migration gate) with a startup integration test on disposable Postgres in `apps/workspace-service/src/workspace.integration.test.ts`
- [X] T051 [P] [US4] Update `packages/stellar/src/reconstruct.ts` and `crates/verification/src/envelope.rs` to accept both v2/v3 `checkout` (3 args, `Settled`) and v4 `checkout_v4` (`SettledV4`, variable args incl. `inline_pq_keys`, USDC SAC, `payee_mux_id`, confidential/ZK payloads) with unit tests in `packages/stellar/src/reconstruct.test.ts` (new) and `crates/verification/tests/settlement.rs`
- [X] T052 [P] [US4] Update `scripts/build-contract.ps1` (keeping v2 `contracts/checkout/abi.json` and `packages/stellar/src/generated/checkout.ts` intact) to verify `contracts/arrangement/abi-v4.json` (new), validate the `v4-pq`/v4 WASM hash, and emit `packages/stellar/src/generated/checkout_v4.ts` (new)
- [X] T053 [P] [US4] Add contract tests for `Key::AllowedAsset` allowlisting, mixed-asset rejection, `CAP-84` `W`-address routing ID preservation, unapproved token rejection, and rollback on failed USDC transfer in `contracts/arrangement/src/test_assets.rs` (new)
- [X] T054 [P] [US4] Add preflight and offline parity tests confirming native XLM fresh `G`-account creation succeeds, USDC to absent `G`-account fails closed, mixed XLM+USDC order rejects, and `MUXED_PAYEE_MISMATCH` fails in `packages/stellar/src/simulate.test.ts` and `crates/verification/tests/assets.rs` (new)

### Contract, Backend, Client & Offline Verification (`US4`)

- [X] T055 [US4] Add `Key::AllowedAsset(Address)` (`__constructor` allowlist for native XLM SAC + Testnet USDC SAC) and `PayeeTarget` (classic `G` vs `CAP-84` muxed contract `W` with `payee_mux_id: Option<u64>`) validation, digest inclusion, and `SettledV4` asset/mux fields in `contracts/arrangement/src/assets.rs` (new), `contracts/arrangement/src/validate.rs`, `contracts/arrangement/src/hash.rs`, `contracts/arrangement/src/lib.rs`, and `contracts/checkout/src/settle.rs`
- [X] T056 [P] [US4] Add `settlement_assets` table and seed Testnet XLM/USDC SAC rows in `apps/workspace-service/src/migrations/004_pq_keys_and_assets.sql` (strictly additive) and expose `allowedAssets` inside `GET /api/v2/capabilities` plus asset/payee-mux validation in `apps/workspace-service/src/catalogValidation.ts` and `apps/workspace-service/src/catalog.ts`
- [X] T057 [US4] Persist, validate, and return v4 fields (`pq_key_id`, `settlement_asset`, `payee_kind`, `payee_mux_id`, `settlement_mode`, `verification_provenance`, `outer_tx_hash`, `inner_tx_hash`) across `POST /api/v2/stems`, `GET /api/v2/stems`, `validateOrderStems`, and `recordSettlement` in `apps/workspace-service/src/catalog.ts`, `apps/workspace-service/src/catalogRepository.ts`, and `apps/workspace-service/src/catalogValidation.ts` (enabling active v4 epoch catalog checkout cutover on Testnet)
- [X] T058 [P] [US4] Enforce single-asset orders, decimal precision formatting/parsing (`apps/studio/src/orders/money.ts` integer smallest units), `allows_fresh_g_creation` preflight check, and `W`-address encoding/decoding in `packages/stellar/src/assets.ts` (new), `packages/stellar/src/simulate.ts`, `packages/stellar/src/build.ts`, and `packages/stellar/src/inspect.ts`
- [X] T059 [P] [US4] Verify `policy.allowedAssets`, transfer asset SAC IDs, and `payeeMuxId` in `crates/verification/src/transfers.rs`, `crates/verification/src/settlement.rs`, `crates/verification/src/policy.rs`, `crates/verification/src/envelope.rs`, and `crates/cli/src/verify.rs`

### Interactive Studio & Verifier UI (`US4`)

- [X] T060 [US4] Update `apps/studio/src/catalog/PublishRecording.tsx` with interactive settlement asset selector (`XLM` / `USDC`), USDC decimal validation, optional Label/Publisher/PRO `W`-address payout mode toggle, validated `W`-address + `u64` mux ID input with live resolved contract preview, and clear inline warning that USDC payouts cannot auto-create unfunded classic `G`-accounts
- [X] T061 [US4] Update `apps/studio/src/catalog/LicenseScreen.tsx`, `apps/studio/src/catalog/LicenseFace.tsx`, `apps/studio/src/catalog/OrderSummary.tsx`, and `apps/studio/src/marketplace/Marketplace.tsx` with currency filter/badges, single-asset cart validation (blocking mixed XLM+USDC selections with actionable swap guidance), USDC trustline/balance check, unfunded-recipient refusal message, and visible `W`-address routing ID on payout lines
- [X] T062 [US4] Update `apps/studio/src/dashboard/MusicianDashboard.tsx` and `apps/studio/src/dashboard/payouts.ts` to separate totals/charts/CSV exports by asset (`XLM` vs `USDC`, never summing unlike currencies) and display `W`-address mux routing ID attribution per sale
- [X] T063 [P] [US4] Preserve `pqKeyId`, `asset`, `payeeMuxId`, `settlementMode`, `viewKeyRef`, and `zkProofRef` across `.sporder`/`.spmix` recovery, recuts, downloads, and campaign reports in `apps/studio/src/catalog/mixRecovery.ts`, `apps/studio/src/catalog/MixDownloads.tsx`, `apps/studio/src/workspace/PurchasedLibrary.tsx`, `apps/studio/src/workspace/campaignReport.ts`, and `apps/studio/src/recut/RecutPanel.tsx` (linking `.stemproof-pq`, `.spview`, and redacted ZK `.stpf` exports)
- [X] T064 [P] [US4] Surface `asset` symbol/contract, `ASSET_*` / `MUXED_PAYEE_*` findings, and `payeeMuxIds` in `apps/verifier/src/Payments.tsx`, `apps/verifier/src/Findings.tsx`, `apps/verifier/src/report/model.ts`, `apps/verifier/src/report/pdf.ts`, `packages/ui/src/explorer.ts`, and `sdk/report.d.ts`

### E2E, Tests & Testnet Evidence (`US4`)

- [X] T065 [P] [US4] Add Studio component tests for currency selector, mixed-asset block, invalid `W`-address error, unfunded-USDC-payee refusal, and separated dashboard totals in `apps/studio/src/catalog/PublishRecording.test.tsx` (new) and `apps/studio/src/dashboard/MusicianDashboard.test.tsx`
- [X] T066 [US4] Add Playwright E2E test covering USDC publish -> `W`-address payout -> filter in Marketplace -> single-asset checkout validation -> Dashboard per-currency split -> Verifier `ASSET_MATCH` + `MUXED_PAYEE_MATCH` in `tests/e2e/usdc-muxed.spec.ts` (new)
- [X] T067 [US4] Run Testnet deployment/rehearsal (or pinned Testnet USDC SAC contract + `W`-address test), recording contract ID, tx hashes, fees, and offline CLI/WASM/SDK parity in `docs/acceptance/usdc-cap84.md` (new)

**Checkpoint**: USDC stablecoin settlement, `CAP-84` `W`-address treasury routing, and shared v4 plumbing (`migrations/runner.ts`, `reconstruct.ts`, `envelope.rs`, `build-contract.ps1`, `catalog.ts`, `.sporder`/`.spmix` recovery) work end-to-end.

---

## Phase 6: User Story 5 - Campaign-Scoped Passkey Smart Accounts and Delegated Spending (CAP-0071) (Priority: P2)

**Goal**: Deliver `contracts/smart-account/` enforcing WebAuthn `secp256r1` passkey root auth, cumulative campaign spend caps, UTC expiry, contract allowlists, and revocable address-bound `CAP-0071` editor/agent delegates with full interactive Studio UI, Dexie v5 migration safety, offline verifier support, and live Testnet proof.

**Independent Test**: Create a passkey campaign smart account with 15-unit cap and expiry in Studio, delegate an editor key via modal, settle 10 units, confirm 8-unit follow-up reverts atomically with clear UI error, revoke delegate with one click and confirm readback, and verify the delegated settlement proof offline (`DELEGATION_VALID`).

### Tests for User Story 5

- [X] T068 [P] [US5] Add Soroban tests for `secp256r1` passkey root auth, `CAP-0071` delegated spend, cumulative cap breach, expiry, unlisted contract, revoked delegate, cross-account replay, private-offer human-approval lock, and atomic rollback of `spent` in `contracts/smart-account/src/test.rs`
- [X] T069 [P] [US5] Add offline verifier tests for smart-account `SorobanAuthorizedInvocation` + `__check_auth` proofs (`DELEGATION_VALID`, `DELEGATION_EXPIRED`, `DELEGATION_REVOKED`, `DELEGATION_CAP_EXCEEDED`) in `crates/verification/tests/delegation.rs`

### Contract, Backend, Client & Offline Verification (`US5`)

- [X] T070 [US5] Create `contracts/smart-account/` (`Cargo.toml`, `src/lib.rs`, `src/types.rs`, `src/policy.rs`, `src/webauthn.rs`) implementing `__check_auth`, `add_delegate`, `revoke_delegate`, `AccountKey::Budget`, `AccountKey::Delegate`, `AccountKey::UsedChallenge`, and `require_human_for_private`; register workspace member in `Cargo.toml`, build [hardened account WASM](../../docs/acceptance/cap71-smart-account.md) (`23,320 B`, hash `c3887ef41ebb17d513fd427a644f46c6d254ab4de996bbaa8e9c8770023be475`), and add deployment script `scripts/deploy-smart-account.ps1`
- [X] T071 [P] [US5] Extend `scripts/build-contract.ps1` to pin `contracts/smart-account/abi.json` and emit `packages/stellar/src/generated/smart_account.ts`
- [X] T072 [P] [US5] Add `campaign_smart_accounts`, `smart_account_delegates`, and `agent_procurements` tables in `apps/workspace-service/src/migrations/007_smart_accounts_and_agents.sql` (numbered 007 because `005_intent_lock.sql` and `006_testnet_assets.sql` already exist) and `/api/v4/smart-accounts` CRUD + delegate/revoke verification routes (verifying on-chain state) in `apps/workspace-service/src/smartAccounts.ts`, mounted in `apps/workspace-service/src/workspace.ts`
- [X] T073 [P] [US5] Bump Dexie schema in `apps/studio/src/orders/db.ts` from v4 to v5 adding `smartAccounts` and `agentSessions` stores with an upgrade migration test proving existing v2/v3/v4 orders and `pqKeys` survive intact in `apps/studio/src/orders/db.test.ts`
- [X] T074 [P] [US5] Implement WebAuthn passkey registration/assertion + `CAP-0071` delegate wallet adapter in `packages/stellar/src/smartAccountWallet.ts` and export from `packages/stellar/src/index.ts`
- [X] T075 [P] [US5] Extend `crates/verification/src/envelope.rs`, `crates/verification/src/settlement.rs`, `crates/verification/src/delegation.rs`, `crates/verification/src/review.rs`, `crates/verification/src/multitrack.rs`, and `crates/cli/src/verify.rs` to authenticate smart-account `SorobanAuthorizedInvocation` proofs offline (both `Address` and Protocol 30 `AddressV2`) alongside classic Ed25519 `G`-account envelopes

### Interactive Studio & Verifier UI (`US5`)

- [X] T076 [US5] Build interactive `CampaignSmartAccountDialog` in `apps/studio/src/workspace/CampaignSmartAccount.tsx` and wire into `apps/studio/src/workspace/Campaigns.tsx`: create passkey (`navigator.credentials.create`), configure per-asset spend cap, max-per-order, UTC expiry, and allowed checkout contract, display Testnet deploy command, enroll with on-chain `get_budget` readback, and display live `spent / cap` meter
- [X] T077 [US5] Add interactive Delegate Management panel inside `apps/studio/src/workspace/CampaignSmartAccount.tsx` (add editor or Supervisor-agent delegate with public key, role, cap, expiry, `required_rights_mask`, and `humanApprovalRequiredForPrivate` toggle; list active/expired/revoked delegates; one-click Revoke confirmation with on-chain readback)
- [X] T078 [US5] Wire optional passkey smart-account connection, active-campaign budget indicator, and clear policy-rejection error banners (over-cap, expired, revoked, unlisted contract) into `apps/studio/src/wallet/WalletContext.tsx` and `apps/studio/src/catalog/LicenseScreen.tsx`
- [X] T079 [P] [US5] Surface `smartAccount`, `delegateId`, and `DELEGATION_*` findings across `apps/verifier/src/Findings.tsx`, `apps/verifier/src/report/model.ts`, `apps/verifier/src/report/pdf.ts`, and `sdk/report.d.ts`

### E2E & Live Rehearsal (`US5`)

- [X] T080 [US5] Add Playwright E2E test (virtual WebAuthn authenticator) covering passkey account creation -> delegate add -> active toggle -> revoke -> post-revoke state -> error code descriptions in `tests/e2e/smart-account.spec.ts`
- [X] T081 [US5] Deploy `contracts/smart-account` to Testnet (`CAPWX3EROJACPRLDOL33W3LGG6W73QF5EOAHWHRJHJ6YQGLKGVPQK5T6`) and record live `add_delegate`, delegated `10 XLM` transfer (`39c35a11...`, ledger `6448644`), failed over-cap `8 XLM` simulation, `revoke_delegate` (`087956af...`, ledger `6448646`), and post-revoke refusal in `docs/acceptance/cap71-smart-account.md`

**Checkpoint**: Passkey campaign smart accounts enforce on-chain spend caps and revocable `CAP-0071` delegation with Dexie v5 migration safety, contract bindings, full interactive UI, offline proof parity, and Testnet evidence.

---

## Phase 7: User Story 6 - Bounded Automated Procurement for Music Supervisor (`x402` / MPP) (Priority: P2)

**Goal**: Connect Studio's `Supervisor` to standardized HTTP `402` (`x402` / MPP) payment challenges bounded by `CAP-0071` campaign spend policies, quarantining any deliverable unless `@stemproof/verify` exits `0`, and pausing with an interactive human-approval modal on private offers, rights escalations, or over-cap challenges.

**Independent Test**: Enable a bounded agent session in Studio, trigger a valid `x402` stem procurement within cap, confirm exit-0 passes into approved queue, confirm tampered/wrong-campaign delivery quarantines (`422` + findings drawer), and confirm private-offer/rights/over-cap requests halt with `409 HUMAN_APPROVAL_REQUIRED` and zero spend.

### Tests for User Story 6

- [X] T082 [P] [US6] Add backend integration tests for HTTP 402 `x402`/MPP challenge emission, single settlement with idempotency key, `@stemproof/verify` exit-0 pass vs exit-1/2 quarantine, and `409 HUMAN_APPROVAL_REQUIRED` refusal in `apps/workspace-service/test/agentPay.test.ts` (new)
- [X] T083 [P] [US6] Add UI tests verifying Supervisor displays remaining delegated budget, quarantine findings, pause/resume controls, and explicit human confirmation modal in `apps/studio/src/supervisor/Supervisor.test.tsx`

### Backend & Client Protocol (`US6`)

- [X] T084 [US6] Implement `x402` / MPP HTTP 402 challenge generator (`X-Payment-Protocol: x402-stellar/1`, `X-Payment-Challenge`), `X-Payment-Proof` settlement verification, `agent_procurements` state machine, idempotency replay guard, and `@stemproof/verify` exit-0 intake gate in `apps/workspace-service/src/agentPay.ts` (new), mounted in `apps/workspace-service/src/workspace.ts`
- [X] T085 [US6] Wire bounded `CAP-0071` delegate spending policy enforcement (max per order, cumulative cap, `required_rights_mask`, mandatory stop for private offers and rights changes) into `apps/workspace-service/src/supervisor.ts` and `apps/workspace-service/src/planner.ts`
- [X] T086 [P] [US6] Implement client `x402` challenge parser / bounded retry handler (reusing Dexie v5 `agentSessions` store from `T073`, never auto-retrying after ambiguous broadcast) in `apps/studio/src/supervisor/agentClient.ts` (new)

### Interactive Studio UI (`US6`)

- [X] T087 [US6] Build interactive Agent Session setup & kill-switch bar inside `apps/studio/src/supervisor/Supervisor.tsx` (link active `CAP-0071` delegate, set max-per-order & required-rights mask, display live remaining budget pill, Pause/Revoke agent button, and clear disabled state when no delegate is configured)
- [X] T088 [US6] Build interactive Procurement Audit Log, Quarantine Detail drawer (showing exact `stemproof/review/2` failing/unknown findings with Hold/Request Replacement actions), and Human Approval Escalation modal (triggered on `409 HUMAN_APPROVAL_REQUIRED` showing exact private terms, price diff, or rights escalation before handing off to manual signing) in `apps/studio/src/supervisor/Supervisor.tsx`, `apps/studio/src/supervisor/Advice.tsx`, and `apps/studio/src/supervisor/client.ts`

### E2E Verification (`US6`)

- [X] T089 [US6] Add Playwright E2E test covering agent session activation -> HTTP 402 challenge -> exit-0 approval -> tampered-WAV quarantine drawer -> `409 HUMAN_APPROVAL_REQUIRED` modal refusal with zero spend in `tests/e2e/supervisor-x402.spec.ts` (new)

**Checkpoint**: Supervisor executes bounded `x402` procurement safely with automatic offline-verification gating, full interactive UI, and explicit human rights boundaries.

---

## Phase 8: User Story 7 - Confidential Negotiated Deal Amounts (OpenZeppelin ERC-7984) (Priority: P2)

**Goal**: Integrate OpenZeppelin's experimental Stellar confidential token implementation as an optional settlement mode for private negotiated offers on Testnet so payout amounts stay encrypted on-chain while authorized clients/auditors verify exact reconciled amounts offline via scoped view keys inside binary `CONF` evidence tables, with full interactive counteroffer/delivery/verifier UI.

**Independent Test**: Toggle Confidential Mode on a private counteroffer, settle checkout, confirm public ledger events contain zero plaintext amounts, export the scoped auditor view key, verify offline in `verifier.html`/CLI/SDK with view key (`Pass / CONFIDENTIAL_MATCH`), without view key (`Unknown / VIEW_KEY_MISSING`), and with wrong key (`Fail / CONFIDENTIAL_MISMATCH`).

### Tests for User Story 7

- [X] T090 [P] [US7] Add contract tests for ERC-7984 confidential private-offer checkout, plaintext leak absence in events, non-private-offer confidential rejection, and rollback on failed proof in `contracts/arrangement/src/test_confidential.rs` (new)
- [X] T091 [P] [US7] Add offline parity tests for `CONF` binary codec and `Pass` (matching view key) / `Unknown` (missing view key) / `Fail` (wrong view key / tampered commitment) in `crates/verification/tests/confidential.rs` (new) and `tests/parity/confidential.test.ts` (new)

### Contract, Backend, Package & Offline Verification (`US7`)

- [X] T092 [US7] Integrate the Testnet OpenZeppelin ERC-7984 confidential transfer adapter for private offers (`allowed_flags & 1024 != 0`, `settlement_mode = 1`) in `contracts/arrangement/src/confidential.rs` (new), `contracts/arrangement/src/validate.rs`, `contracts/arrangement/src/lib.rs`, and `contracts/checkout/src/settle.rs`
- [X] T093 [P] [US7] Persist and validate `pq_key_id`, `pq_sig`, and `confidential_mode` on private offers and counteroffers in `apps/workspace-service/src/permissions.ts` with unit tests in `apps/workspace-service/test/permissions.test.ts` (new)
- [X] T094 [P] [US7] Add `confidential_order_metadata` table in `apps/workspace-service/src/migrations/009_confidential_and_zk.sql` (new) and authenticated scoped view-key delivery endpoint `POST /api/v4/deliveries/:orderId/view-key` (never exposed on public endpoints or catalog responses, audited on access) in `apps/workspace-service/src/permissions.ts` and `apps/workspace-service/src/reviewEvidence.ts`
- [X] T095 [P] [US7] Implement bounded binary `CONF` section codec (max 2 MiB) in `crates/package/src/confidential.rs` (new), regenerate `packages/protocolLimits.ts`, and implement offline ERC-7984 commitment + view-key reconciliation in `crates/verification/src/confidential.rs` (new), `crates/verification/src/settlement.rs`, `crates/wasm/src/lib.rs`, and `crates/cli/src/verify.rs`

### Interactive Studio & Verifier UI (`US7`)

- [X] T096 [US7] Add interactive Confidential Settlement toggle (`Plaintext` vs `Encrypted ERC-7984`) on private counteroffer creation/acceptance with clear explanation of what stays public (payer/payee addresses) vs encrypted (amounts) and mandatory view-key backup notice in `apps/studio/src/catalog/Permissions.tsx` and `apps/studio/src/catalog/LicenseScreen.tsx`
- [X] T097 [US7] Add interactive Auditor View-Key Export/Copy dialog (showing recipient warning, download `.spview` key file, and copy-with-clear action) inside `apps/studio/src/catalog/Delivery.tsx` and redacted-amount display on `apps/studio/src/dashboard/MusicianDashboard.tsx`
- [X] T098 [US7] Add interactive View-Key attachment/dropzone input inside `apps/verifier/src/Review.tsx` (distinctly presenting `Unknown / VIEW_KEY_MISSING` prompt with attach action, `Pass / CONFIDENTIAL_MATCH` with reconciled amount, and `Fail / CONFIDENTIAL_MISMATCH` error) plus redacted/authorized rendering in `apps/verifier/src/Payments.tsx`, `apps/verifier/src/report/model.ts`, `apps/verifier/src/report/pdf.ts`, and `sdk/report.d.ts`

### E2E & Live Rehearsal (`US7`)

- [X] T099 [US7] Add Playwright E2E test covering confidential counteroffer toggle -> checkout -> missing view-key `Unknown` -> attach matching view-key `Pass` -> attach wrong view-key `Fail` in `tests/e2e/confidential-erc7984.spec.ts` (new)
- [X] T100 [US7] Rehearse confidential private-offer checkout on Testnet (confirming zero plaintext payout amount in explorer events) and record tx hash + parity evidence in `docs/acceptance/erc7984-confidential.md` (new)

**Checkpoint**: Private negotiated deals keep payout amounts confidential publicly while staying fully auditable offline with interactive view-key UX.

---

## Phase 8.1 — ZK transfers and end-to-end encrypted offers (US7)

- [X] T100a Build the pinned OpenZeppelin fork with the ZK verifier and enroll a separate Testnet deployment. Check the deployed binary hashes and reject non-ZK proofs.
- [X] T100b Prepare transfer proofs locally and bind the settlement to the encrypted transfer. Distinguish historical receipts from ZK receipts in the CLI, SDK, offline review and dashboard.
- [X] T100c Authenticate browser inbox keys with each wallet. Encrypt offers and replies, enforce nonce scope and verify decrypted grants before checkout.
- [X] T100d Rehearse with two wallets through Chromium, check database redaction and reconcile real certified payouts. Record evidence and trust boundaries in [the Testnet rehearsal](../../docs/acceptance/zk-confidential.md).

---

## Phase 9: User Story 8 - Zero-Knowledge Private Campaign Compliance (`CAP-74` BN254 / `CAP-75` Poseidon) (Priority: P3)

**Goal**: Prove private commercial terms satisfy musician price floor, permitted edit flags, and client brief commitment without exposing negotiated fees or brand identity on-chain or to redacted third-party auditors, using native Protocol 25 BN254 pairing checks and Poseidon hashing on Testnet, with interactive proof-generation and redacted audit UI.

**Independent Test**: Build circuit reproducibly, register pinned verifying key, generate proof in Studio browser worker, settle compliance checkout, export redacted compliance package, verify offline (`Pass / ZK_PROOF_MATCH` with redacted fee/brand), and confirm mutated floor, flipped flag, wrong brief commitment, and replayed order fail on-chain and offline.

### Tests for User Story 8

- [X] T101 [P] [US8] Add circuit soundness tests (valid proof passes; below-floor price, disallowed flag, wrong campaign/recipient, expired use time, and altered salt fail witness generation) in `circuits/private-terms/tests/compliance.test.ts` (new)
- [X] T102 [P] [US8] Add contract and offline verifier negative tests (`ZK_PROOF_MATCH`, `ZK_PROOF_INVALID`, `ZK_VK_UNTRUSTED`, `ZK_INPUT_MISMATCH`, cross-order replay) in `contracts/arrangement/src/test_zk.rs` (new) and `crates/verification/tests/zk.rs` (new)

### Circuit, Contract, Backend, Package & Offline Verification (`US8`)

- [X] T103 [US8] Author BN254 Groth16 + Poseidon compliance circuit, deterministic build script, and pinned verifying-key hash manifest in `circuits/private-terms/compliance.circom` (new), `circuits/private-terms/build.ps1` (new), and `circuits/private-terms/vk-manifest.json` (new)
- [X] T104 [US8] Implement `register_zk_vk` (`FleetAdmin`-gated) and on-chain `e.crypto().bn254().pairing_check(...)` verification binding `(network_id, contract_id, order_id, grant_digest, terms_commitment, brief_commitment)` in `contracts/arrangement/src/zk.rs` (new) and `contracts/arrangement/src/lib.rs`
- [X] T105 [P] [US8] Add `zk_order_proofs` table in `apps/workspace-service/src/migrations/011_zk_order_proofs.sql` (preserve the deployed checksum of 009) and `POST /api/v4/orders/:orderId/zk-proof` handler storing proof bytes privately in R2 in `apps/workspace-service/src/reviewEvidence.ts`
- [X] T106 [P] [US8] Implement bounded binary `ZKPF` section codec (max 64 KiB) in `crates/package/src/zk_table.rs` (new), regenerate `packages/protocolLimits.ts`, add pinned `zkVerifyingKeys` policy check in `crates/verification/src/policy.rs`, and implement offline BN254 verification in `crates/verification/src/zk.rs` (new), `crates/wasm/src/lib.rs`, and `crates/cli/src/verify.rs`

### Interactive Studio & Verifier UI (`US8`)

- [X] T107 [US8] Build client-side ZK proof generation worker (`apps/studio/src/catalog/zkWorker.ts` (new)) and interactive Redacted Compliance Export dialog inside `apps/studio/src/catalog/Delivery.tsx` (progress bar, Cancel button, side-by-side preview of *What stays hidden* vs *What is proven*, download redacted `.stpf` compliance bundle, clear failure state if witness constraints fail)
- [X] T108 [P] [US8] Surface `ZK_PROOF_*` findings, pinned `vkHash`, redacted public-input summary, and compliance status badges in `apps/verifier/src/Findings.tsx`, `apps/verifier/src/Review.tsx`, `apps/verifier/src/report/model.ts`, `apps/verifier/src/report/pdf.ts`, and `sdk/report.d.ts`

### E2E & Live Rehearsal (`US8`)

- [X] T109 [US8] Add Playwright E2E test covering ZK proof generation worker -> redacted export download -> offline Verifier `ZK_PROOF_MATCH` with fee/brand redacted -> tampered proof `ZK_PROOF_INVALID` in `tests/e2e/zk-compliance.spec.ts` (new)
- [X] T110 [US8] Rehearse `register_zk_vk` + ZK-compliant checkout on Testnet and record vkHash, tx hash, CPU/fee measurements, and offline parity in `docs/acceptance/zk-compliance.md` (new)

**Checkpoint**: Redacted third-party auditors verify private deal compliance offline without seeing negotiated fees or brand names.

---

## Phase 10: User Story 9 - Governed Contract Fleet Upgrades and State Continuity (`CAP-85` / `CAP-86`) (Priority: P3)

**Goal**: Enable multi-party governed atomic contract fleet upgrades and storage migrations preserving 100% of historical `Key::Order` markers, `Key::PqKey` entries, replay protection, and dated offline policy verification across Testnet deployments.

**Independent Test**: Deploy prior epoch with settled orders and registered PQ keys on a disposable network, run `scripts/migrate-fleet.ps1 -DryRun` and authorized execution, confirm unauthorized call aborts with zero changes, confirm all markers/PQ keys survive intact, confirm replay rejection holds, and confirm pre-upgrade offline proofs still pass under original policy snapshots.

### Tests for User Story 9

- [X] T111 [P] [US9] Add contract migration tests covering unauthorized upgrade refusal, `FleetAdmin == None` permanent freeze, mid-migration rollback atomicity, and preservation of historical `Order` markers and `PqKey` entries in `contracts/arrangement/src/test_migrate.rs` (new)

### Implementation for User Story 9

- [X] T112 [US9] Implement `FleetAdmin`-gated `migrate_fleet` entrypoint with `Key::SchemaVersion` tracking and `CAP-85`/`CAP-86` persistent-storage invariants in `contracts/arrangement/src/migrate.rs` (new) and `contracts/arrangement/src/lib.rs`
- [X] T113 [US9] Create operator dry-run, storage snapshot diff, governance confirmation, and rollback-verification script in `scripts/migrate-fleet.ps1` (new)
- [X] T114 [US9] Add epoch-continuity test confirming pre-upgrade `stemproof/policy/1` and `stemproof/policy/2` deliveries verify identically after simulated fleet upgrade in `crates/verification/tests/migration_continuity.rs` (new)
- [X] T115 [US9] Document operator upgrade/rollback runbook, multi-sig governance thresholds, and historical-policy retention procedure in `docs/operations/fleet-upgrades.md` (new)

**Checkpoint (v4 ABI & Policy Freeze)** — [Runbook and Testnet evidence](../../docs/operations/fleet-upgrades.md). Ledger `6464265` advanced three opt-in checkout instances to schema 5. Retain the reviewed v4 WASM pins and dated `stemproof/policy/2` snapshots for Testnet recovery and offline replay.

---

## Phase 11: User Story 2 - Testnet release rehearsal (Priority: P1)

**Goal**. Use the existing Testnet app to demonstrate a checkout, recovery and offline delivery. Keep all eight capabilities in scope. Preserve the working demo and historical trust files. No new network, deployment stack or paid assets are needed.

### Testnet evidence

The links point to prior results. Check the contract, deployment and evidence type for each claim before using it in the submission. A feature may have its own Testnet contract. Never combine different orders into one transaction claim.

| Capability | Check | Existing evidence |
| --- | --- | --- |
| Hybrid post-quantum signing | Match the key binding and signed grant to the checkout. Verify the edition offline. | [US3](../../docs/acceptance/cap87-pq.md) |
| Testnet USDC | Match the asset and amounts in the order, settlement and report. Keep fees in test XLM. | [US4](../../docs/acceptance/usdc-cap84.md) |
| Multiplexed treasury payouts | Match the treasury contract and complete routing ID. Reject a changed ID. | [US4](../../docs/acceptance/usdc-cap84.md) |
| Passkey smart accounts | Check the campaign budget, delegated purchase and refusal after revocation. | [US5](../../docs/acceptance/cap71-smart-account.md) |
| Supervisor purchases | Check one bounded purchase, verifier acceptance, quarantine and human approval boundaries. | [US6](../../docs/acceptance/x402-agent-pay.md) |
| Confidential payments | Check matching, missing and incorrect view keys. Keep openings out of public evidence. | [US7](../../docs/acceptance/zk-confidential.md) |
| ZK compliance | Verify a permitted brief, reject a mismatch and check the redacted export. Disclose setup limitations. | [US8](../../docs/acceptance/zk-compliance.md) |
| Governed upgrades | Check preserved orders, keys and historical reports. Identify the isolated rollback drill separately. | [US9](../../docs/operations/fleet-upgrades.md) |

### Testnet checks

- [X] T116 [P] [US2] Verify Testnet identity in `packages/stellar/src/identity.ts`, `packages/stellar/src/wallet.ts`, `apps/workspace-service/src/config.ts` and `scripts/assert-testnet.ps1`. Test mismatched networks, stale sessions, unknown epochs and foreign backups with disposable data. Require zero unintended signatures, sends or writes.
- [X] T117 [P] [US2] Compare CLI, browser and SDK findings under the original Testnet trust files in `crates/verification/tests/scope.rs` and `scripts/check-sdk.mjs`. Reject wrong-network or mismatched deployment evidence and preserve historical findings.
- [X] T118 [P] [US2] Check `apps/verifier/src/Listening.tsx` and `apps/verifier/src/DemoChecks.tsx` for clear historical replay labels. Verify the guided demo and offline files never prompt for a wallet, fund an account or send a transaction.
- [X] T119 [US2] Check `apps/workspace-service/src/workspace.ts`, `apps/workspace-service/src/hostedReceipts.ts` and `packages/stellar/src/deployment.ts` against the eight rows above. Verify active and recovery-only profiles, fresh capability responses and refusal of unsupported assets or modes without fallback.
- [X] T120 [US2] Repeat the [interruption rehearsal](../../docs/acceptance/gate-a-recovery.md) on the candidate with controlled Testnet accounts and disposable storage. Check registration, stopped-collector refusal, restart, expired history, missing inputs and exactly-once delivery. Record the actual evidence and limits in `docs/acceptance/gate-a-recovery.md`.
- [X] T121 [US2] Follow [the rehearsal](quickstart.md#8-testnet-release-rehearsal-us2). Trace a Testnet checkout to three musician payouts and its delivered WAV. Separately compare both historical masters offline, switch the brief and export the client report. Record verified results in `docs/demo/rehearsal.md`.
- [X] T122 [US2] Reconcile the eight rows and the checkout trace with `README.md` and `docs/release/checklist.md`. Label the tested revision, Testnet contract IDs, transaction hashes, local checks, replay dates, missing evidence and independent review limits. Exclude private inputs and signing material.

**Checkpoint**. A reviewer can trace the three payouts and reproduce the offline campaign decision without buying assets. The historical demo remains available even if Testnet is unavailable.

---

## Phase 12: Polish, Cross-Cutting Hardening & Release Gates

**Purpose**: Offline HTML & demo rebuilds, Developer Portal/SDK v4 vectors, license/security notices, full negative matrix verification, CI/coverage/mutation gates, responsive rendered UI review across every new dialog/state, operational observability, and submission/documentation updates.

- [X] T133 [P] Rebuild and verify standalone offline HTML bundles (`scripts/build-offline.ts` -> `verifier.html`, `studio-offline.html` preserving `connect-src 'none'` and bounded WASM size incl. `ml-dsa 0.1.3` + `CONF` + `ZKPF`) and refresh bundled demo snapshot via `scripts/build-demo.ps1` (`pnpm demo:package`, checksums, `demo/notices.zip`)
- [X] T134 [P] Update `apps/verifier/src/Developers.tsx`, `sdk/intake.mjs`, `sdk/browser.ts`, and `sdk/README.md` with interactive v4 test vectors (`PQ_MATCH`, `ASSET_MATCH`, `MUXED_PAYEE_MATCH`, `DELEGATION_VALID`, `CONFIDENTIAL_MATCH`/`VIEW_KEY_MISSING`, `ZK_PROOF_MATCH`) and verify `node scripts/check-sdk.mjs`
- [X] T135 [P] Update `THIRD_PARTY_NOTICES.md`, `scripts/licenses.ps1`, `scripts/browser-notices.ts`, and `scripts/audit-exceptions.json` for newly added dependencies (`ml-dsa 0.1.3`, OpenZeppelin ERC-7984, Circom/Poseidon runtime) and pass dependency/security audit
- [X] T136 [P] Add per-network/epoch redacted operational metrics (head lag, policy/TTL margin, registration failures, pending age vs retention, archive lag, queue depth, lease conflicts, proof size, verification errors, fee deviations, access denials) in `apps/workspace-service/src/workspace.ts` and `apps/receipt-service/src/logging.ts`
- [X] T137 [P] Verify clean-checkout build, typecheck, lint, unit, contract, SDK, parity, security, coverage, and mutation checks in `.github/workflows/verify.yml` (rejecting non-Testnet targets and any signing or funding during offline replay)
- [X] T138 Complete rendered UI review across `320`, `390`, `768`, and `1440 px` viewports in light and dark themes covering EVERY new interactive surface (`PqKeyDialog`, USDC/`W`-address publish & checkout & dashboard, `CampaignSmartAccountDialog` & delegates, Supervisor `x402` budget/quarantine/escalation modal, ERC-7984 toggle & view-key export/dropzone, ZK proof worker & redacted export/report, Testnet labels, wallet mismatch and replay states, pending recovery & empty catalog, keyboard focus, screen-reader labels, contrast, zero clipped addresses/fees) saving disposable screenshots in `.local/ui-review/`
- [X] T139 [P] Run full `specs/stellar-2026-dual-network/quickstart.md` rehearsal including `pnpm demo -Check -Port 5307`, `node scripts/checkout-costs.mjs`, `pnpm test:replay`, `node scripts/check-sdk.mjs`, and `pwsh -NoProfile -File scripts/migrate-fleet.ps1 -DryRun`
- [X] T140 [P] Update `README.md`, `PRODUCT.md`, `DESIGN.md`, `SECURITY.md`, `apps/workspace-service/README.md`, `apps/receipt-service/README.md`, `sdk/README.md`, `.env.example`, and `docs/operations/*` strictly reflecting actually deployed/verified capabilities, retention obligations, and standing-grant limitations (preserving historical dated evidence)
- [X] T141 Perform final Full Orbit submission & DoraHacks verification audit (public repo, runnable `pnpm demo`, labeled Testnet hashes and contract IDs, trust assumptions, dependency credits, zero emojis, zero secrets, `git status` clean on `main`) recorded in `docs/release/checklist.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Done (`T001`-`T006`).
- **Phase 2 (Foundational)**: Done (`T007`-`T016`).
- **Phase 3 (`US1` · Gate A)**: Done (`T017`-`T027`, live tx `7086dafa...` ledger `6440277`).
- **Phase 4 (`US3` · CAP-87 PQ)**: Done (`T028`-`T049`, live Testnet `CC7FIA...`, tx `d00a65a4...`, `docs/acceptance/cap87-pq.md`).
- **Phase 5 (`US4` · USDC + CAP-84 `W`-addresses + shared v4 plumbing)**: Depends on `US3` (`T049`). Lands `migrations/runner.ts` startup hook (`T050`), `reconstruct.ts`/`envelope.rs` `checkout_v4` support (`T051`), `build-contract.ps1` v4 ABI/bindings (`T052`), catalog v4 column wiring (`T057`), and `.sporder`/`.spmix`/recut/library propagation (`T063`).
- **Phase 6 (`US5` · CAP-0071 Smart Accounts)**: Independent contract package `contracts/smart-account/` — can run in parallel with `US4` on Testnet; lands Dexie v5 migration (`T073`) and `smart_account.ts` bindings (`T071`).
- **Phase 7 (`US6` · `x402` Supervisor)**: Depends on `US5` (`CAP-0071` delegates + Dexie v5 `agentSessions`).
- **Phase 8 (`US7` · ERC-7984 Confidential)**: Depends on `US4` v4 contract types (private offers only); updates `permissions.ts` (`T093`).
- **Phase 9 (`US8` · CAP-74/75 ZK Compliance)**: Depends on `US4`/`US7` v4 contract types.
- **Phase 10 (`US9` · CAP-85/86 Fleet Upgrades)**: Depends on `US4`-`US8` v4 schema stabilization.
- **Phase 11 (`US2` · Testnet release rehearsal)** uses the recovery baseline and the supported deployments from US3–US9. Complete T116–T122 before final submission checks.
- **Phase 12 (Polish & Release Gates)** retains T133–T141. Final submission checks depend on the Phase 11 rehearsal.

### Parallel Opportunities

- `US4`: `T050`, `T051`, `T052`, `T053`, `T054` in parallel; `T056`, `T058`, `T059`, `T063`, `T064` in parallel once `T055` lands.
- `US5`: `T068`, `T069` in parallel; `T071`, `T072`, `T073`, `T074`, `T075`, `T079` in parallel after `T070`.
- `US6`: `T082`, `T083`, `T086` in parallel.
- `US7`: `T090`, `T091` in parallel; `T093`, `T094`, `T095` in parallel after `T092`.
- `US8`: `T101`, `T102` in parallel, then `T105`, `T106`, `T107`, `T108` after `T104`.
- `US2`: Run T116–T118 independently. Check the profiles in T119 before T120–T121 and reconcile the evidence in T122.
- Polish: `T133`, `T134`, `T135`, `T136`, `T137`, `T139`, `T140` in parallel.

## Implementation status

- Phases 1–11 record 126 checks, including T100a–T100d. Phase 12 adds nine release checks (T133–T141). T123–T132 are retired.
- All 135 entries are checked. See the [release audit](../../docs/release/checklist.md) for dated evidence, limitations and the distinction between verification and hackathon submission.
- Work on `main` only. Never use the production database from `.env` for tests or rehearsals.
