# Tasks: StemProof 2026 Stellar Capabilities and Dual-Network Platform

**Input**: Design documents from `specs/stellar-2026-dual-network/`
**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [checkout-v4.md](contracts/checkout-v4.md), [dual-network-api.md](contracts/dual-network-api.md), [offline-evidence-v4.md](contracts/offline-evidence-v4.md), [quickstart.md](quickstart.md)
**Absorbs**: [specs/dual-network/plan.md](../dual-network/plan.md) (Sections 1-12, R1-R7, Gates A-F)

**Tests**: Automated contract, unit, parity, negative, E2E, and disposable-environment tests are included for every user story. Deterministic CI tests MUST contain zero skipped required cases, zero live secrets, and MUST NOT touch the production database referenced in `.env`.

**Organization**: Tasks execute **Testnet-first**: close out Gate A recovery (`US1`), build and stabilize the 2026 Stellar capabilities on Testnet (`US3`-`US9`), freeze the v4 contract ABI and `stemproof/policy/2` schema, and then execute the Mainnet dual-network split and Gates B-F (`US2`) once against the final audited contracts.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Parallelizable (different files, no dependency on incomplete tasks)
- **[Story]**: User story label (`[US1]` through `[US9]`; omitted on Setup, Foundational, and Polish phases)
- Every task cites exact repository file paths (new files are explicitly noted)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Verify pinned toolchain, offline caches, disposable dual-environment harnesses, and migration scaffolding without modifying production `.env` data.

- [X] T001 Verify pinned Rust 1.93.0, `wasm32v1-none`, `wasm32-unknown-unknown`, Stellar CLI 30.0.1, `wasm-bindgen` 0.2.130, Node 24, and pnpm 10.22.0 via `scripts/check-tools.ps1`
- [X] T002 [P] Confirm `cargo fetch --locked`, `pnpm install --frozen-lockfile`, and existing `fixtures/index.json` baseline checksums via `scripts/check-fixtures.ps1`
- [X] T003 [P] Extend `apps/workspace-service/test/pg-harness.ts` to bootstrap two isolated disposable PostgreSQL 17 clusters (`testnet_db` and `mainnet_db`) with separate migration and least-privilege runtime principals (strictly typechecked; live PG 17 cluster smoke test pending Docker daemon or PostgreSQL server `share/postgres.bki`)
- [X] T004 [P] Create additive SQL migration runner separating schema execution from seed scripts in `apps/workspace-service/src/migrations/runner.ts` (new)
- [X] T005 [P] Record baseline `1, 2, 3, 4, 8, 16` license resource measurements into `dist/quality/checkout-costs.json` via `scripts/checkout-costs.mjs`
- [X] T006 [P] Add workspace placeholder entries for `contracts/smart-account` (new) and `circuits/private-terms` (new) documentation check in `Cargo.toml` (only activated in their respective phases)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core network identity, DB/R2 environment guards, separated migrations vs Testnet seeds, per-network fee policies, and scoped SEP-53 v2 auth challenges that block user story work.

**CRITICAL**: Complete Phase 2 before starting `US1` or `US3`-`US9`. Do NOT run destructive SQL against `.env`.

- [ ] T007 Separate schema creation from Testnet seed routines in `apps/workspace-service/src/catalogSeeds.ts`, `apps/workspace-service/src/index.ts`, and `apps/workspace-service/src/workspace.ts` so Mainnet starts schema-only and excludes demo audio, biographies, and fixture vectors
- [ ] T008 Add read-only `environment_identity` table and additive dual-network columns (`network_id`, `deployment_epoch`, `settlement_asset`, `payee_kind`, `payee_mux_id`, `pq_key_id`, `trust_snapshots`) in `apps/workspace-service/src/migrations/002_dual_network_identity.sql` (new)
- [ ] T009 [P] Add environment identity verification checks before migrations, seeds, pruning, job claims, or webhook dispatch in `apps/workspace-service/src/config.ts`, `apps/workspace-service/check-env.mjs`, and `apps/workspace-service/src/r2.ts`
- [ ] T010 Unify browser-safe immutable network and deployment identity registry (`testnet-p30-20261218-v2-1`, `testnet-p30-20261219-v3-1`, `testnet-p30-20261221-v3-2`, unenrolled Mainnet placeholder) with exact epoch resolution and cross-checked Testnet/Mainnet network IDs and native SACs in `packages/stellar/src/identity.ts`, `packages/stellar/src/deployment.ts`, `packages/stellar/src/network.ts`, `packages/stellar/src/types.ts`, and `packages/stellar/src/index.ts` (implemented in uncommitted working tree with `crates/verification/tests/network_registry.rs` — verify tests & commit)
- [ ] T011 [P] Replace global `cachedServer` with per-network/endpoint/revision cached RPC transports with independent health checks, rate budgets, circuit breakers, zero redirects, and zero auto-retries in `packages/stellar/src/network.ts` and `packages/stellar/src/networkUrls.test.ts` (implemented in uncommitted working tree with `packages/stellar/src/network.test.ts` — verify tests & commit)
- [ ] T012 [P] Replace fixed `100` stroop inclusion bid (`simulate.ts`) and implicit `10_000_000` ceiling (`inspect.ts`) with documented per-network fee policy enforcement (inclusion, resource, combined fee, reserve, liabilities, sponsorship, subentries, max gross debit) in `packages/stellar/src/feePolicy.ts` (new), `packages/stellar/src/build.ts`, `packages/stellar/src/simulate.ts`, and `packages/stellar/src/inspect.ts` (`resourceFee` bounds and `readArchivedEntries` added in uncommitted working tree; fixed `100` / `10_000_000` remain)
- [ ] T013 [P] Version off-chain SEP-53 v2 auth challenge encoder (`origin`, `network`, `epoch`, `wallet`, `action`, `resource`, `payload`, `nonceId`, `nonce`, `expiresAt`) with atomic single-use SQL consumption in `apps/workspace-service/src/authNonce.ts` and `apps/workspace-service/src/migrations/002_dual_network_identity.sql`
- [ ] T014 Update independent client challenge reconstruction and move signature-bearing buyer original/list requests out of URL query strings into bounded POST bodies or headers in `apps/studio/src/catalog/api.ts`, `apps/studio/src/workspace/cloudFiles.ts`, and `apps/workspace-service/src/catalog.ts`
- [ ] T015 [P] Add unit tests verifying network ID/SAC vectors in TS and Rust, unrecognized profile refusal, per-network fee ceiling enforcement, and SEP-53 v2 replay/origin-mismatch rejection in `packages/stellar/src/transaction.test.ts` and `apps/workspace-service/src/workspace.test.ts`
- [ ] T016 Add additive `checkout_intents` and `pilot_exposure_ledger` tables with unique active-payer partial index in `apps/workspace-service/src/migrations/003_checkout_intents.sql` (new)

**Checkpoint**: Unified identity registry, environment guards, separated migrations/seeds, fee policy, and SEP-53 v2 auth ready.

---

## Phase 3: User Story 1 - Crash-Safe Payment Recovery and Pre-Send Durability (Priority: P1) · MVP / Gate A

**Goal**: Complete R1-R7 from `specs/dual-network/plan.md` so closing the browser after broadcast and losing recent RPC history still recovers both multitrack and 3-slot purchases exactly once without double charging.

**Independent Test**: Run `pwsh -NoProfile -File scripts/test.ps1 -Suite service`, `scripts/test.ps1 -Suite signing`, and controlled `scripts/test-testnet.ps1` interruption rehearsal; verify zero sends when collector is stopped, and single send / single sale / single webhook / exit-0 offline proof when interrupted after broadcast.

### Tests for User Story 1

- [X] T017 [P] [US1] Reproduce current registration gap (R1) and verify post-fix recovery across empty catalog, expired RPC history, restarted collector, and restored journal in `tests/recovery/payment-recovery.test.ts` and `tests/e2e/payment-recovery.spec.ts` (committed in `c364deb`)
- [ ] T018 [P] [US1] Complete remaining recovery negative tests: fee-bump wrapped tx reconciliation and Stellar Core time-bound equality (`-1s`, `0s`, `+1s`) in `tests/recovery/payment-recovery.test.ts` and `crates/verification/tests/settlement.rs` (pre-existing bundle w/ empty catalog and stopped-collector zero-send checks already committed in `c364deb`)

### Implementation for User Story 1

- [X] T019 [US1] Implement shared durable pre-send submission coordinator (R2) used by both `purchaseMix` and `checkout` with `GET /v1/receipts/{profile}/ready`, register rate limit, and idempotent `PUT /v1/receipts/{profile}/{hash}` without sending signed envelopes/audio/private terms in `apps/studio/src/catalog/submitCheckout.ts`, `apps/studio/src/catalog/submitCheckout.test.ts`, `apps/studio/src/catalog/arrangement.ts`, `apps/studio/src/catalog/payment.ts`, and `apps/receipt-service/src/api.ts` (committed in `c364deb`)
- [ ] T020 [US1] Close remaining server-side crash windows (R3) by backing client-side reservation/stage lock (`apps/studio/src/orders/db.ts`, `apps/studio/src/catalog/submitCheckout.ts`, committed in `c364deb`; `assertPaymentAttempt` uncommitted) with persistent `checkout_intents` state checks in `apps/workspace-service/src/catalog.ts`
- [X] T021 [P] [US1] Expose bounded settlement-only WASM recovery entry `verifyPublicSettlement` using `verify_licenses` (v3) and `verify` (v2) in `crates/wasm/src/studio.rs`, `apps/studio/src/receipts/verify.ts`, and `tests/parity/wasm-exports.test.ts` (committed in `c364deb`, cleaned up in `acbf5ca`)
- [X] T022 [US1] Remove circular live-lookup dependency (R4): fallback to hosted bundle in `POST /api/v2/orders` when RPC is gone and add bounded multipart `POST /api/v2/orders/recover` (aliased at `/api/v3/history/orders/recover`, 20 MiB proof cap separate from 4 MiB JSON limit) in `apps/workspace-service/src/catalog.ts` and `apps/workspace-service/src/hostedReceipts.ts` (committed in `c364deb`; `trust_snapshots` enrollment tracked in `T086`)
- [X] T023 [US1] Enforce idempotent order writes (R5): unique `license_orders_tx_hash_uidx` in `apps/workspace-service/src/marketplace-schema.sql`, conflict rejection for digest/ledger/hash/stemIds, single outbox insert, and unlisted-stem delivery survival in `apps/workspace-service/src/catalogRepository.ts` and `apps/workspace-service/src/webhooks.ts` (committed in `c364deb`)
- [ ] T024 [P] [US1] Align Stellar Core time-bound equality checks (`min_time <= close_time <= max_time`) and distinct RPC send outcomes (`PENDING`, `DUPLICATE`, `TRY_AGAIN_LATER`, `ERROR`, wrong hash) across `packages/stellar/src/build.ts`, `packages/stellar/src/marker.ts`, `packages/stellar/src/simulate.ts`, `packages/stellar/src/lookup.ts`, and `crates/verification/src/envelope.rs`
- [ ] T025 [P] [US1] Implement paginated marker-ledger `recoverHash` lookup and explicit fee-bump wrapper parsing (outer hash + inner invocation, events, payer, fee payer) in `packages/stellar/src/recoverHash.ts`, `apps/receipt-service/src/capture.ts`, and `crates/verification/src/envelope.rs`
- [ ] T026 [US1] Update recovery UI (R6) to display bounded wait, order lock reference, irrecoverable-input honesty (never prompt a second payment), and resume flow in `apps/studio/src/catalog/PurchaseRecovery.tsx` and `apps/studio/src/catalog/Orders.tsx` (`Delivery.tsx` / `OrderSummary.tsx` minor updates in `c364deb`)
- [ ] T027 [US1] Execute live Testnet interruption and stopped-collector no-send rehearsal (R7) using `apps/workspace-service/test/recovery.live.mjs` (script committed in `c364deb`) with dedicated controlled accounts and disposable Postgres/R2 via `scripts/test-testnet.ps1`, recording hashes, fees, deltas, and CLI/browser parity in `docs/acceptance/gate-a-recovery.md` (new)

**Checkpoint (Gate A)**: STOP until R1-R7 pass on the existing Testnet site. Then proceed to building and stabilizing the 2026 Stellar capabilities on Testnet (`US3`-`US9`) before splitting Mainnet (`US2`).

---

## Phase 4: User Story 3 - Quantum-Resistant Long-Lived Grants and Editions (CAP-87) (Priority: P1)

**Goal**: Implement production-ready Hybrid `Ed25519 + ML-DSA-44` signing and verification on Testnet using an immutable content-addressed on-chain PQ key registry (`Key::PqKey(owner, sha256(pk))`), deduplicated `inline_pq_keys` fallback for unfunded `CAP-0073` musicians, FIPS 204 context separation, browser WASM `ml-dsa 0.1.3` signing bound via SEP-53 cert, binary `PQKG`/`PQSG` evidence tables keeping JSON `< 128 KiB`, and `1, 2, 3, 4, 8, 16` license budget gates.

**Independent Test**: Register an ML-DSA-44 key with PoP, settle 16-license hybrid checkout (and worst-case all-inline unfunded checkout), assert `checkout-costs.mjs` stays within `tx_max_size_bytes` (`132,096 B`), `100M` test-host CPU, `40 MiB` memory, and `200 KB` disk reads, verify JSON manifest `< 128 KiB`, and match CLI/WASM/SDK verdicts on valid, tampered, unbound, and cross-context cases.

### Tests for User Story 3

- [ ] T028 [P] [US3] Add contract tests for `register_pq_key` PoP verification, key rotation immutability, wrong-owner rejection, hybrid grant verification, deduplicated `inline_pq_keys` fallback, and cross-context rejection in `contracts/arrangement/src/test_pq.rs` (new)
- [ ] T029 [P] [US3] Add offline parity and tampering tests for `PQKG`/`PQSG` binary parsing, `limits::RECORD` (`128 KiB`) enforcement, `PQ_MATCH`, `PQ_MISMATCH`, `PQ_KEY_UNBOUND`, `PQ_KEY_MISSING`, and edition PQ signatures in `crates/package/tests/pq_tables.rs` (new), `crates/verification/tests/pq.rs` (new), and `tests/parity/pq.test.ts` (new)

### Implementation for User Story 3

- [ ] T030 [US3] Add `register_pq_key`, `get_pq_key`, `Key::PqKey(owner, sha256(pk))`, deduplicated `inline_pq_keys: Vec<BytesN<1312>>` fallback, SEP-53 wallet binding check, and FIPS 204 context-separated `ml_dsa_44_verify` into `contracts/arrangement/src/pq_registry.rs` (new), `contracts/arrangement/src/hash.rs`, `contracts/arrangement/src/validate.rs`, `contracts/arrangement/src/lib.rs`, and `contracts/checkout/src/types.rs`
- [ ] T031 [P] [US3] Add `ml-dsa = "0.1.3"` (matching `Cargo.lock`) to `crates/package/Cargo.toml` and `crates/verification/Cargo.toml`, implement bounded binary `PQKG`/`PQSG` table codecs and manifest digest pointers in `crates/package/src/pq_tables.rs` (new), `crates/package/src/limits.rs`, `crates/package/src/manifest.rs`, and `crates/package/src/signatures.rs`, and regenerate `packages/protocolLimits.ts` via `scripts/protocol-limits.mjs`
- [ ] T032 [US3] Implement hybrid `Ed25519 + ML-DSA-44` grant and edition verification with `StemProof/v4/*` contexts in `crates/verification/src/pq.rs` (new), `crates/verification/src/identity.rs`, `crates/verification/src/review.rs`, and `crates/verification/src/multitrack.rs`
- [ ] T033 [P] [US3] Compile `ml-dsa = "0.1.3"` into browser WASM for FIPS 204 keygen, PoP signing, grant signing, and edition signing (no JS crypto reimplementation) in `crates/wasm/Cargo.toml`, `crates/wasm/src/pq.rs` (new), and `crates/wasm/src/lib.rs`
- [ ] T034 [P] [US3] Add AES-256-GCM + PBKDF2 (310,000 iterations) encrypted browser PQ keystore (`pqKeys` Dexie v3 store), exportable backup integration, and SEP-53 wallet PQ binding cert flow in `packages/stellar/src/pqKeys.ts` (new) and `apps/studio/src/workspace/recoveryExport.ts`
- [ ] T035 [P] [US3] Add `pq_key_bindings` migration and `/api/v4/pq-keys` endpoints verifying both wallet binding cert and ML-DSA-44 PoP server-side in `apps/workspace-service/src/migrations/004_pq_keys_and_assets.sql` (new) and `apps/workspace-service/src/pqKeys.ts` (new)
- [ ] T036 [US3] Wire PQ key registration, inline fallback badge for unfunded `CAP-0073` musicians, hybrid grant publishing, and hybrid edition signing into `apps/studio/src/catalog/PublishRecording.tsx`, `apps/studio/src/catalog/Permissions.tsx`, `apps/studio/src/catalog/EditionPanel.tsx`, and `apps/studio/src/catalog/LicenseScreen.tsx`
- [ ] T037 [P] [US3] Surface `PQ_MATCH` / `PQ_MISMATCH` / `PQ_KEY_UNBOUND` / `PQ_KEY_MISSING`, `pqAlgorithm`, and `pqKeyIds` across `apps/verifier/src/Findings.tsx`, `apps/verifier/src/report/pdf.ts`, `apps/verifier/src/Developers.tsx`, and `sdk/report.d.ts`
- [ ] T038 [US3] Extend `scripts/checkout-costs.mjs` to assert `1, 2, 3, 4, 8, 16` license budgets for both registry-backed (~62.7 KB) and worst-case all-inline (~83.6 KB) hybrid checkouts against `132,096 B`, `100M` test-host CPU, `40 MiB` memory, and `200 KB` disk reads; deploy Testnet v4 contract epoch and regenerate bindings via `scripts/build-contract.ps1` and `scripts/build-bindings.ps1`

**Checkpoint**: Hybrid `Ed25519 + ML-DSA-44` grants and editions verified on-chain, in browser WASM, CLI, and SDK with proven 16-license headroom.

---

## Phase 5: User Story 4 - Stablecoin Licensing Settlement (USDC) and CAP-84 `W`-Address Treasury Routing (Priority: P1)

**Goal**: Enable allowlisted single-asset-per-order settlement in USDC SAC alongside native XLM (keeping `CAP-0073` fresh `G`-account creation native-XLM only) and Protocol 30 `CAP-84` muxed contract `W`-address treasury payouts for labels/publishers/PROs on Testnet.

**Independent Test**: Publish recordings priced in USDC (including one `W`-address treasury destination), execute atomic checkout, confirm absent classic `G`-account USDC payout fails in preflight, confirm unapproved tokens reject, and verify `ASSET_MATCH` + `MUXED_PAYEE_MATCH` + `payeeMuxId` identically in CLI, browser, and SDK.

### Tests for User Story 4

- [ ] T039 [P] [US4] Add contract tests for `Key::AllowedAsset` allowlisting, mixed-asset rejection, `CAP-84` `W`-address routing ID preservation, and unapproved token rejection in `contracts/arrangement/src/test_assets.rs` (new)
- [ ] T040 [P] [US4] Add preflight and offline parity tests confirming native XLM fresh `G`-account creation succeeds, USDC to absent `G`-account fails closed, and `MUXED_PAYEE_MISMATCH` fails in `packages/stellar/src/simulate.test.ts` and `crates/verification/tests/assets.rs` (new)

### Implementation for User Story 4

- [ ] T041 [US4] Add `Key::AllowedAsset(Address)` and `PayeeTarget` (classic `G` vs `CAP-84` muxed contract `W` with `payee_mux_id: Option<u64>`) validation and order-digest inclusion in `contracts/arrangement/src/assets.rs` (new), `contracts/arrangement/src/validate.rs`, `contracts/arrangement/src/hash.rs`, and `contracts/checkout/src/settle.rs`
- [ ] T042 [P] [US4] Add `settlement_assets` table in `apps/workspace-service/src/migrations/004_pq_keys_and_assets.sql` and enforce single-asset orders + `allows_fresh_g_creation` rules in `packages/stellar/src/simulate.ts`, `packages/stellar/src/build.ts`, `packages/stellar/src/inspect.ts`, and `apps/workspace-service/src/catalogValidation.ts`
- [ ] T043 [P] [US4] Verify `policy.allowedAssets`, transfer asset SAC IDs, and `payeeMuxId` in `crates/verification/src/transfers.rs`, `crates/verification/src/settlement.rs`, `crates/verification/src/policy.rs`, and `crates/verification/src/envelope.rs`
- [ ] T044 [US4] Add currency selector (`XLM` / `USDC`) and optional label/PRO `W`-address destination input with clear routing-ID display in `apps/studio/src/catalog/PublishRecording.tsx`, `apps/studio/src/catalog/LicenseScreen.tsx`, `apps/studio/src/dashboard/MusicianDashboard.tsx`, and `apps/studio/src/dashboard/payouts.ts`
- [ ] T045 [P] [US4] Surface `asset` symbol/contract and `payeeMuxIds` in `apps/verifier/src/Payments.tsx`, `apps/verifier/src/report/pdf.ts`, `packages/ui/src/explorer.ts`, and `sdk/report.d.ts`

**Checkpoint**: USDC stablecoin settlement and `CAP-84` `W`-address treasury routing work end-to-end and verify offline.

---

## Phase 6: User Story 5 - Campaign-Scoped Passkey Smart Accounts and Delegated Spending (CAP-0071) (Priority: P2)

**Goal**: Deliver `contracts/smart-account/` enforcing WebAuthn `secp256r1` passkey root auth, cumulative campaign spend caps, UTC expiry, contract allowlists, and revocable address-bound `CAP-0071` editor/agent delegates with offline verifier support on Testnet.

**Independent Test**: Run `cargo test -p stemproof-smart-account` and Playwright E2E flow: create passkey campaign account with 15-unit cap, delegate editor key, settle 10 units, confirm 8-unit follow-up reverts atomically, revoke delegate, confirm subsequent auth fails, and verify delegated settlement proof offline.

### Tests for User Story 5

- [ ] T046 [P] [US5] Add Soroban tests for `secp256r1` passkey root auth, `CAP-0071` delegated spend, cumulative cap breach, expiry, unlisted contract, revoked delegate, cross-account replay, and atomic rollback of `spent` in `contracts/smart-account/src/test.rs` (new)
- [ ] T047 [P] [US5] Add offline verifier tests for smart-account `SorobanAuthorizedInvocation` + `__check_auth` proofs (`DELEGATION_VALID`, `DELEGATION_EXPIRED`, `DELEGATION_REVOKED`, `DELEGATION_CAP_EXCEEDED`) in `crates/verification/tests/delegation.rs` (new)

### Implementation for User Story 5

- [ ] T048 [US5] Create `contracts/smart-account/` (`Cargo.toml`, `src/lib.rs`, `src/types.rs`, `src/policy.rs`, `src/webauthn.rs`) implementing `__check_auth`, `add_delegate`, `revoke_delegate`, `AccountKey::Budget`, `AccountKey::Delegate`, `AccountKey::UsedChallenge`, and `human_approval_required_for_private` enforcement; register member in `Cargo.toml`
- [ ] T049 [P] [US5] Add `campaign_smart_accounts`, `smart_account_delegates`, and `agent_procurements` tables in `apps/workspace-service/src/migrations/005_smart_accounts_and_agents.sql` (new) and endpoints `/api/v4/smart-accounts*` in `apps/workspace-service/src/smartAccounts.ts` (new)
- [ ] T050 [P] [US5] Implement WebAuthn passkey + `CAP-0071` delegate wallet adapter in `packages/stellar/src/smartAccountWallet.ts` (new) and wire optional smart-account connection (Testnet / eligible epoch only) into `packages/stellar/src/wallet.ts` and `apps/studio/src/wallet/WalletContext.tsx`
- [ ] T051 [P] [US5] Extend `crates/verification/src/envelope.rs`, `crates/verification/src/settlement.rs`, and `crates/verification/src/delegation.rs` (new) to authenticate smart-account `SorobanAuthorizedInvocation` proofs offline alongside classic Ed25519 `G`-account envelopes
- [ ] T052 [US5] Add campaign smart-account creation, cap/expiry dashboard, editor delegate invite, and one-click revoke controls in `apps/studio/src/workspace/Campaigns.tsx` and `apps/studio/src/workspace/AccountPanel.tsx`

**Checkpoint**: Passkey campaign smart accounts enforce on-chain spend limits and revocable `CAP-0071` delegation with offline proof parity.

---

## Phase 7: User Story 6 - Bounded Automated Procurement for Music Supervisor (`x402` / MPP) (Priority: P2)

**Goal**: Connect Studio's `Supervisor` to standardized HTTP `402` (`x402` / MPP) payment challenges bounded by `CAP-0071` campaign spend policies, quarantining any deliverable unless `@stemproof/verify` exits `0`, and pausing for human sign-off on private offers or rights changes.

**Independent Test**: Run Supervisor `x402` integration suite: settle valid bounded challenge once, confirm tampered or wrong-campaign delivery is quarantined (`422` + findings), and confirm private offer / rights escalation / over-cap requests halt with `409 HUMAN_APPROVAL_REQUIRED` and zero spend.

### Tests for User Story 6

- [ ] T053 [P] [US6] Add backend integration tests for HTTP 402 `x402`/MPP challenge emission, single settlement with idempotency key, `@stemproof/verify` exit-0 pass vs exit-1/2 quarantine, and `409 HUMAN_APPROVAL_REQUIRED` refusal in `apps/workspace-service/test/agentPay.test.ts` (new)
- [ ] T054 [P] [US6] Add UI tests verifying Supervisor displays remaining delegated budget, quarantine findings, and explicit human confirmation pause for private offers or rights changes in `apps/studio/src/supervisor/Supervisor.test.tsx`

### Implementation for User Story 6

- [ ] T055 [US6] Implement `x402` / MPP HTTP 402 challenge generator, `X-Payment-Proof` settlement check, `agent_procurements` state machine, and `@stemproof/verify` exit-0 intake gate in `apps/workspace-service/src/agentPay.ts` (new)
- [ ] T056 [US6] Wire bounded `CAP-0071` delegate spending policy enforcement (max per order, cumulative cap, `required_rights_mask`, mandatory human stop for private offers and rights changes) into `apps/workspace-service/src/supervisor.ts` and `apps/workspace-service/src/planner.ts`
- [ ] T057 [US6] Add Supervisor agent budget pill, procurement audit log, quarantine alert card, and human-approval escalation modal in `apps/studio/src/supervisor/Supervisor.tsx`, `apps/studio/src/supervisor/Advice.tsx`, and `apps/studio/src/supervisor/client.ts`

**Checkpoint**: Supervisor executes bounded `x402` procurement safely with automatic offline-verification gating and explicit human rights boundaries.

---

## Phase 8: User Story 7 - Confidential Negotiated Deal Amounts (OpenZeppelin ERC-7984) (Priority: P2)

**Goal**: Integrate OpenZeppelin's audited ERC-7984 Confidential Tokens as an optional settlement mode for private negotiated offers on Testnet so payout amounts stay encrypted on-chain while authorized clients/auditors verify exact reconciled amounts offline via scoped view keys inside binary `CONF` evidence tables.

**Independent Test**: Complete a confidential private-offer checkout; verify public ledger events expose zero plaintext amounts; verify offline report returns `Pass / CONFIDENTIAL_MATCH` with view key, `Unknown / VIEW_KEY_MISSING` without view key, and `Fail / CONFIDENTIAL_MISMATCH` with wrong key or altered commitment proof.

### Tests for User Story 7

- [ ] T058 [P] [US7] Add contract tests for ERC-7984 confidential private-offer checkout, plaintext leak absence in events, non-private-offer confidential rejection, and rollback on failed proof in `contracts/arrangement/src/test_confidential.rs` (new)
- [ ] T059 [P] [US7] Add offline parity tests for `CONF` binary codec and `Pass` (matching view key) / `Unknown` (missing view key) / `Fail` (wrong view key / tampered commitment) in `crates/verification/tests/confidential.rs` (new) and `tests/parity/confidential.test.ts` (new)

### Implementation for User Story 7

- [ ] T060 [US7] Integrate audited OpenZeppelin ERC-7984 confidential transfer adapter for private offers (`allowed_flags & 1024 != 0`, `settlement_mode = 1`) in `contracts/arrangement/src/confidential.rs` (new), `contracts/arrangement/src/validate.rs`, and `contracts/checkout/src/settle.rs`
- [ ] T061 [P] [US7] Add `confidential_order_metadata` table in `apps/workspace-service/src/migrations/006_confidential_and_zk.sql` (new) and authenticated scoped view-key delivery endpoint `POST /api/v4/deliveries/:orderId/view-key` (never exposed publicly) in `apps/workspace-service/src/permissions.ts` and `apps/workspace-service/src/reviewEvidence.ts`
- [ ] T062 [P] [US7] Implement bounded binary `CONF` section codec (max 2 MiB) in `crates/package/src/confidential.rs` (new) and offline ERC-7984 commitment + view-key reconciliation in `crates/verification/src/confidential.rs` (new) and `crates/verification/src/settlement.rs`
- [ ] T063 [US7] Add confidential settlement toggle on private counteroffers, redacted public ledger badge, and authorized auditor view-key attachment/export UX in `apps/studio/src/catalog/Permissions.tsx`, `apps/studio/src/catalog/Delivery.tsx`, `apps/verifier/src/Review.tsx`, and `apps/verifier/src/Payments.tsx`

**Checkpoint**: Private negotiated deals keep payout amounts confidential publicly while staying fully auditable offline with scoped view keys.

---

## Phase 9: User Story 8 - Zero-Knowledge Private Campaign Compliance (`CAP-74` BN254 / `CAP-75` Poseidon) (Priority: P3)

**Goal**: Prove private commercial terms satisfy musician price floor, permitted edit flags, and client brief commitment without exposing negotiated fees or brand identity on-chain or to redacted third-party auditors, using native Protocol 25 BN254 pairing checks and Poseidon hashing on Testnet.

**Independent Test**: Build circuit reproducibly, register pinned verifying key, run valid compliance checkout and offline audit with redacted private fields, then verify mutated price below floor, flipped disallowed flag, wrong campaign commitment, and cross-order proof replay all fail on-chain and offline.

### Tests for User Story 8

- [ ] T064 [P] [US8] Add circuit soundness tests (valid proof passes; below-floor price, disallowed flag, wrong campaign/recipient, expired use time, and altered salt fail witness generation) in `circuits/private-terms/tests/compliance.test.ts` (new)
- [ ] T065 [P] [US8] Add contract and offline verifier negative tests (`ZK_PROOF_MATCH`, `ZK_PROOF_INVALID`, `ZK_VK_UNTRUSTED`, `ZK_INPUT_MISMATCH`, cross-order replay) in `contracts/arrangement/src/test_zk.rs` (new) and `crates/verification/tests/zk.rs` (new)

### Implementation for User Story 8

- [ ] T066 [US8] Author BN254 Groth16 + Poseidon compliance circuit, deterministic build script, and pinned verifying-key hash manifest in `circuits/private-terms/compliance.circom` (new), `circuits/private-terms/build.ps1` (new), and `circuits/private-terms/vk-manifest.json` (new)
- [ ] T067 [US8] Implement `register_zk_vk` (`FleetAdmin`-gated) and on-chain `e.crypto().bn254().pairing_check(...)` verification binding `(network_id, contract_id, order_id, grant_digest, terms_commitment, brief_commitment)` in `contracts/arrangement/src/zk.rs` (new) and `contracts/arrangement/src/lib.rs`
- [ ] T068 [P] [US8] Add `zk_order_proofs` table in `apps/workspace-service/src/migrations/006_confidential_and_zk.sql` and `POST /api/v4/orders/:orderId/zk-proof` handler storing proof bytes privately in R2 in `apps/workspace-service/src/reviewEvidence.ts`
- [ ] T069 [P] [US8] Implement bounded binary `ZKPF` section codec (max 64 KiB) in `crates/package/src/zk_table.rs` (new), pinned `zkVerifyingKeys` policy check in `crates/verification/src/policy.rs`, and offline BN254 verification in `crates/verification/src/zk.rs` (new)
- [ ] T070 [US8] Add client-side proof generation worker, redacted compliance export button, and `ZK_PROOF_*` report cards in `apps/studio/src/catalog/Delivery.tsx`, `apps/verifier/src/Findings.tsx`, and `apps/verifier/src/report/pdf.ts`

**Checkpoint**: Redacted third-party auditors verify private deal compliance offline without seeing negotiated fees or brand names.

---

## Phase 10: User Story 9 - Governed Contract Fleet Upgrades and State Continuity (`CAP-85` / `CAP-86`) (Priority: P3)

**Goal**: Enable multi-party governed atomic contract fleet upgrades and storage migrations preserving 100% of historical `Key::Order` markers, `Key::PqKey` entries, replay protection, and dated offline policy verification before Mainnet enrollment.

**Independent Test**: Deploy prior epoch with settled orders and registered PQ keys on a disposable network, run `scripts/migrate-fleet.ps1 -DryRun` and authorized execution, confirm unauthorized call aborts with zero changes, confirm all markers/PQ keys survive intact, confirm replay rejection holds, and confirm pre-upgrade offline proofs still pass under original policy snapshots.

### Tests for User Story 9

- [ ] T071 [P] [US9] Add contract migration tests covering unauthorized upgrade refusal, `FleetAdmin == None` permanent freeze, mid-migration rollback atomicity, and preservation of historical `Order` markers and `PqKey` entries in `contracts/arrangement/src/test_migrate.rs` (new)

### Implementation for User Story 9

- [ ] T072 [US9] Implement `FleetAdmin`-gated `migrate_fleet` entrypoint with `Key::SchemaVersion` tracking and `CAP-85`/`CAP-86` persistent-storage invariants in `contracts/arrangement/src/migrate.rs` (new) and `contracts/arrangement/src/lib.rs`
- [ ] T073 [US9] Create operator dry-run, storage snapshot diff, governance confirmation, and rollback-verification script in `scripts/migrate-fleet.ps1` (new)
- [ ] T074 [US9] Add epoch-continuity test confirming pre-upgrade `stemproof/policy/1` and `stemproof/policy/2` deliveries verify identically after simulated fleet upgrade in `crates/verification/tests/migration_continuity.rs` (new)

**Checkpoint (v4 ABI & Policy Freeze)**: All targeted 2026 Stellar capabilities (`US3`-`US9`) are verified on Testnet and the v4 contract ABI / `stemproof/policy/2` schema are frozen before deploying Mainnet.

---

## Phase 11: User Story 2 - Isolated Testnet and Mainnet Environments with Explicit Real-Money Consent (Priority: P1) · Gates B-F

**Goal**: Execute Sections 2-12 of `specs/dual-network/plan.md` against the **frozen v4 contract ABI**: isolated Vercel projects, Heroku apps, Postgres databases, R2 buckets, receipt collectors, wallet scoping, real-money review/consent UI, independent Mainnet trust policies, expected-network verification flags, negative isolation suites, and manual Mainnet promotion/rollback gates.

**Independent Test**: Run two isolated disposable stacks (Testnet and Mainnet dry-run) with the same wallet address; confirm every network-mixing and credential-swap test fails closed, Mainnet writes stay disabled until Gates B-F pass, and stopping/rolling back one environment leaves the other and offline verification unaffected.

### Tests for User Story 2

- [ ] T075 [P] [US2] Add network-mixing and credential-swap negative tests (passphrase, network ID, SAC, checkout, epoch, policy, validators, endpoint, archive, listing, permission, nonce, session, review token, backup, bucket, DB, collector) in `tests/parity/network-isolation.test.ts` (new) and `apps/workspace-service/src/workspace.integration.test.ts`
- [ ] T076 [P] [US2] Add Mainnet-only CLI/WASM/SDK refusal test asserting genuine Testnet delivery returns `NETWORK_MISMATCH` without rewriting historical findings in `crates/verification/tests/scope.rs` and `scripts/check-sdk.mjs`
- [ ] T077 [P] [US2] Add Playwright E2E tests covering Mainnet confirmation modal, unsaved-draft preservation on cross-origin switch, absent Friendbot/session wallet on Mainnet, disabled write state, and foreign backup refusal in `tests/e2e/dual-network.spec.ts` (new)

### Implementation for User Story 2

- [ ] T078 [US2] Switch `GET /api/v2/capabilities` (aliased at `/api/v3/capabilities`) from `max-age=300` to `Cache-Control: no-store` and finish startup single-network route enforcement (rejecting foreign deployments, unknown epochs, mismatched sessions, and mounting 3-slot/history routes on Testnet only) in `apps/workspace-service/src/workspace.ts`, `apps/workspace-service/src/catalog.ts`, and `apps/workspace-service/src/hostedReceipts.ts` (`deployment.network`/`maxLicenses`/`privateOffers` and `recovery-only` guard started in uncommitted working tree)
- [ ] T079 [P] [US2] Extend collector profile allowlist (`receiptDeployment` and `assertCollector` added in uncommitted working tree) to multi-profile config and replace single process-wide `running` flag with fair per-epoch queue scheduling keeping capture independent of archive assembly in `apps/receipt-service/src/config.ts`, `apps/receipt-service/src/api.ts`, `apps/receipt-service/src/server.ts`, `apps/receipt-service/src/store.ts`, `apps/receipt-service/src/worker.ts`, `apps/receipt-service/src/capture.ts`, `apps/receipt-service/src/archive.ts`, `apps/receipt-service/src/exnode.ts`, `apps/receipt-service/src/recover.ts`, `apps/receipt-service/src/retention.ts`, and `scripts/recover-receipt.ts`
- [ ] T080 [P] [US2] Run representative Mainnet public-ledger proof capacity benchmarks (18 MiB RPC, 4 MiB XDR, 20 MiB proof, 60 s timeout, 256 MiB Go memory, archive lag, including PQ/Confidential/ZK payload sizes) and record results before any deployment in `docs/acceptance/mainnet-proof-capacity.md` (new)
- [ ] T081 [P] [US2] Enforce immutable wallet scope, hard-block `sessionWallet` and Friendbot inside loading/funding/signing functions on Mainnet, qualify Varial/Freighter first (disabling unqualified adapters on Mainnet), and enforce classic Ed25519 `G`-account active master-key/threshold checks for initial Mainnet launch in `packages/stellar/src/wallet.ts`, `packages/stellar/src/sessionWallet.ts`, `packages/stellar/src/errors.ts`, and `apps/studio/src/wallet/WalletContext.tsx` (`signingPassphrase` and `verifiedNetworkHead` started in uncommitted working tree)
- [ ] T082 [P] [US2] Scope R2 storage operations, review storage/uploads, studio sync, and local IndexedDB caches/backups to exact `{ networkId, deploymentEpoch }` with strict pre-mutation rejection of foreign restores in `apps/workspace-service/src/r2.ts`, `apps/workspace-service/src/reviewStorage.ts`, `apps/workspace-service/src/reviewUpload.ts`, `apps/workspace-service/src/studioSync.ts`, `apps/studio/src/orders/db.ts`, `apps/studio/src/timeline/projects.ts`, `apps/studio/src/catalog/mixRecovery.ts`, `apps/studio/src/marketplace/favorites.ts`, `apps/studio/src/workspace/accountSync.ts`, `apps/studio/src/workspace/accountCache.ts`, and `apps/studio/src/workspace/accountOrders.ts` (`trustSnapshot` binding added in uncommitted `verify.ts`, `mixRecovery.ts`, `recoveryExport.ts`)
- [ ] T083 [US2] Implement explicit two-step Mainnet review/consent checkout UI (integer smallest-unit arithmetic via `apps/studio/src/orders/money.ts`, payout inspection, max fee, max gross debit, mandatory recoverable `.sporder` or account backup verification, invalidation on any edit, explicit standing-grant unlisting disclosure) in `apps/studio/src/catalog/LicenseScreen.tsx`, `apps/studio/src/catalog/LicenseFace.tsx`, `apps/studio/src/catalog/OrderSummary.tsx`, and `apps/studio/src/catalog/Delivery.tsx`
- [ ] T084 [US2] Add labeled network header indicator (`Testnet · Test XLM` vs `Mainnet · Real XLM`), confirmed cross-origin switch (saving drafts, clearing session, no transferred tokens/IDs/referrer), and consolidated allowlisted explorer URL builders in `apps/studio/src/App.tsx`, `apps/studio/src/HostEntry.tsx`, `packages/ui/src/AppShell.tsx`, `packages/ui/src/Journey.tsx`, and `packages/ui/src/explorer.ts`
- [ ] T085 [P] [US2] Scope `MusicianDashboard`, `PurchasedLibrary`, campaigns, activity, review links, and exports strictly to the active environment, ensuring review URLs emit the issuing origin and never cross-probe in `apps/studio/src/dashboard/MusicianDashboard.tsx`, `apps/studio/src/dashboard/payouts.ts`, `apps/studio/src/workspace/PurchasedLibrary.tsx`, `apps/studio/src/workspace/Campaigns.tsx`, `apps/studio/src/workspace/Activity.tsx`, `apps/studio/src/workspace/campaignStore.ts`, `apps/studio/src/workspace/ReviewShareModal.tsx`, `apps/verifier/src/ClientReview.tsx`, and `apps/verifier/src/Decision.tsx`
- [ ] T086 [P] [US2] Replace fixture `livePolicy`, Studio fixture trust pin, and `reviewEvidence.ts` fixture reads with enrolled `trust_snapshots` rows, require explicit network/file in `crates/verification/examples/checkpoint.rs`, add `--expected-network` / `--mainnet-only` across CLI, WASM, SDK, and verifier UI, and version decision receipts in `apps/workspace-service/src/reviewEvidence.ts`, `crates/verification/src/policy.rs`, `crates/verification/src/approval.rs`, `crates/cli/src/policy.rs`, `crates/cli/src/verify.rs`, `packages/ui/src/receipt.ts`, `sdk/index.d.ts`, `sdk/intake.mjs`, and `apps/verifier/src/Review.tsx`
- [ ] T087 [P] [US2] Update webhooks (`stemproof/event/2` with `network`, `epoch`, `asset`, `provenance`) and enforce pilot allowlists plus atomic `pilot_exposure_ledger` caps in `apps/workspace-service/src/webhooks.ts`, `apps/workspace-service/src/catalog.ts`, and `sdk/receiver.mjs`
- [ ] T088 [US2] Split frontend packaging and deployment workflows: generate target-specific Vercel configs (rejecting secrets, wrong backend origins, Friendbot, or Testnet RPC in Mainnet builds), keep auto-deploy on `main` Testnet-only, and add manual approval-gated Mainnet promotion + independent rollback job in `scripts/package-vercel.mjs`, `apps/studio/public/_headers`, `scripts/dev.mjs`, `scripts/preview.mjs`, and `.github/workflows/deploy.yml`
- [ ] T089 [US2] Execute Gates B-F readiness, commercial-hosting check, cost budget approval, dry-run Testnet safety assertions (`scripts/assert-testnet.ps1`, `scripts/deploy-testnet.ps1`), controlled Mainnet deployment/purchase checklist against the frozen v4 contract, and pause/rollback drill recorded in `docs/release/dual-network-gates.md` (new)

**Checkpoint (Gates B-F)**: Dual-network isolation verified on disposable stacks; Mainnet stays disabled until Gates C-F receive explicit operator approval.

---

## Phase 12: Polish, Cross-Cutting Hardening & Release Gates

**Purpose**: Full negative matrix verification, CI/coverage/mutation gates, responsive rendered UI review, operational observability, and submission/documentation updates.

- [ ] T090 [P] Add per-network/epoch redacted operational metrics (head lag, policy/TTL margin, registration failures, pending age vs retention, archive lag, queue depth, lease conflicts, proof size, verification errors, fee deviations, access denials) in `apps/workspace-service/src/workspace.ts` and `apps/receipt-service/src/logging.ts`
- [ ] T091 [P] Verify clean-checkout build, typecheck, lint, unit, contract, SDK, parity, security, coverage, and mutation checks in `.github/workflows/verify.yml` (rejecting Testnet funding paths in Mainnet builds and default Mainnet sends in scripts)
- [ ] T092 Complete rendered UI review across `320`, `390`, `768`, and `1440 px` viewports in light and dark themes (both networks, 7-decimal amounts, real fee estimates, empty catalog, pending recovery, blocked receipt, PQ badge, USDC/`W`-address, smart-account cap, Supervisor quarantine, confidential missing view key, redacted ZK view, keyboard focus, screen-reader labels, zero clipped addresses/fees) saving disposable screenshots in `.local/ui-review/`
- [ ] T093 [P] Run full `specs/stellar-2026-dual-network/quickstart.md` rehearsal including `pnpm demo -Check -Port 5307`, `node scripts/checkout-costs.mjs`, `pnpm test:replay`, `node scripts/check-sdk.mjs`, and `pwsh -NoProfile -File scripts/migrate-fleet.ps1 -DryRun`
- [ ] T094 [P] Update `README.md`, `PRODUCT.md`, `DESIGN.md`, `SECURITY.md`, `apps/workspace-service/README.md`, `apps/receipt-service/README.md`, `sdk/README.md`, `.env.example`, and `docs/operations/*` strictly reflecting actually deployed/verified capabilities, retention obligations, and standing-grant limitations (preserving historical dated evidence)
- [ ] T095 Perform final Full Orbit submission & DoraHacks verification audit (public repo, runnable `pnpm demo`, labeled Testnet/Mainnet hashes and contract IDs, trust assumptions, dependency credits, zero emojis, zero secrets, `git status` clean on `main`) recorded in `docs/release/checklist.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Starts immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1; blocks all user stories.
- **Phase 3 (`US1` · Gate A)**: Depends on Phase 2. **HARD STOP** — close out Gate A on the existing Testnet site first.
- **Phase 4 (`US3` · CAP-87 PQ)**: Depends on Gate A (`US1`). Establishes `contracts/arrangement` v4 PQ registry and binary evidence framing on Testnet.
- **Phase 5 (`US4` · USDC + CAP-84 `W`-addresses)**: Depends on `US3` (`T030`) since both modify `contracts/arrangement` v4 ABI.
- **Phase 6 (`US5` · CAP-0071 Smart Accounts)**: Depends on Phase 2; independent contract package `contracts/smart-account/` (can run in parallel with `US3`/`US4` on Testnet).
- **Phase 7 (`US6` · `x402` Supervisor)**: Depends on `US5` (uses `CAP-0071` delegated campaign accounts).
- **Phase 8 (`US7` · ERC-7984 Confidential)**: Depends on `US3`/`US4` v4 contract types (private offers only).
- **Phase 9 (`US8` · CAP-74/75 ZK Compliance)**: Depends on `US3`/`US4`/`US7` v4 contract types.
- **Phase 10 (`US9` · CAP-85/86 Fleet Upgrades)**: Depends on `US3`-`US8` v4 contract schema stabilization.
- **Phase 11 (`US2` · Dual-Network Mainnet Split & Gates B-F)**: Depends on Gate A (`US1`) and v4 ABI/policy freeze (`US3`-`US9`) so Mainnet enrolls the final audited contracts once without double deployment or re-audit.
- **Phase 12 (Polish & Release Gates)**: Depends on all targeted user stories being complete.

### Parallel Opportunities

- Phase 1: `T002`, `T003`, `T004`, `T005`, `T006` run in parallel.
- Phase 2: `T009`, `T011`, `T012`, `T013`, `T015` run in parallel once `T007`/`T008`/`T010` land.
- `US1`: `T018`, `T024`, `T025` in parallel.
- `US3`: `T028`, `T029` in parallel; `T031`, `T033`, `T034`, `T035`, `T037` in parallel after `T030`.
- Cross-story parallelism on Testnet: `US5` (`contracts/smart-account/`) can run in parallel with `US3`/`US4` because it lives in an isolated contract package.
- `US2`: `T075`, `T076`, `T077` in parallel; `T079`, `T080`, `T081`, `T082`, `T085`, `T086`, `T087` in parallel.

---

## Parallel Example: User Story 3 (`CAP-87` Hybrid PQ)

```text
# After T030 (contract v4 PQ registry & inline fallback) completes:
T031: "Add ml-dsa 0.1.3 binary PQKG/PQSG codecs in crates/package/src/pq_tables.rs"
T033: "Compile ml-dsa 0.1.3 into browser WASM in crates/wasm/src/pq.rs"
T034: "Implement AES-GCM wrapped pqKeys store in packages/stellar/src/pqKeys.ts"
T035: "Add pq_key_bindings migration & /api/v4/pq-keys in apps/workspace-service/src/pqKeys.ts"
T037: "Surface PQ findings in apps/verifier/src/Findings.tsx & sdk/report.d.ts"
```

---

## Implementation Strategy

### Wave 1 — Stabilize Testnet Recovery Baseline (MVP / Gate A)
1. Complete Phase 1 (Setup) + Phase 2 (Foundational — verify & commit uncommitted registry/transport diff in `T010`/`T011`).
2. Complete Phase 3 (`US1`, remaining R1-R7 items `T018`, `T020`, `T024`-`T027`) on the existing Testnet site.

### Wave 2 — High-Impact 2026 Stellar Capabilities on Testnet
3. Complete Phase 4 (`US3`, `CAP-87` hybrid `Ed25519 + ML-DSA-44` with `checkout-costs.mjs` 1-16 gate).
4. Complete Phase 5 (`US4`, USDC SAC + `CAP-84` `W`-address routing).
5. Complete Phase 6 (`US5`, `CAP-0071` passkey smart accounts) followed by Phase 7 (`US6`, `x402` Supervisor procurement gate).

### Wave 3 — Advanced Privacy & Upgrade Governance on Testnet
6. Complete Phase 8 (`US7`, ERC-7984 confidential private payouts), Phase 9 (`US8`, `CAP-74`/`75` ZK compliance), and Phase 10 (`US9`, `CAP-85`/`86` fleet upgrades).

### Wave 4 — Freeze v4 & Ship Isolated Mainnet Dual-Network (Gates B-F)
7. Complete Phase 11 (`US2`, dual-network split, Mainnet consent UI, independent trust/collectors, Vercel/Heroku split, and Gates B-F) once against the frozen v4 contracts.
8. Complete Phase 12 (Polish, full CI/mutation/rendered UI review, docs, and DoraHacks submission check).

---

## Notes

- Total tasks: **95** (`T001`-`T095`) — **11** `[X]` (**5** committed: `T017`, `T019`, `T021`, `T022`, `T023`; **6** Phase 1 uncommitted: `T001`-`T006`, with `T003` live PG 17 cluster execution pending Docker daemon or server `share/postgres.bki`), **84** remaining `[ ]` (with `T010`, `T011` implemented in uncommitted working tree awaiting verification/commit, and partial uncommitted progress noted on `T012`, `T020`, `T078`, `T079`, `T081`, `T082`)
- Task breakdown: Setup `6`, Foundational `10`, `US1` `11`, `US3` `11`, `US4` `7`, `US5` `7`, `US6` `5`, `US7` `6`, `US8` `7`, `US9` `4`, `US2` `15`, Polish `6`
- Branch policy: all work remains on `main`; do not create branches or commit without explicit approval
- Never run tests or migrations against the production database referenced in `.env`
