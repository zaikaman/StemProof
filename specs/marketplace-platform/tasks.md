# Tasks: StemProof Music Marketplace and Production Platform

**Input**: Design documents from `/specs/marketplace-platform/`
**Prerequisites**: [plan.md](file:///d:/RealStemProof/specs/marketplace-platform/plan.md), [spec.md](file:///d:/RealStemProof/specs/marketplace-platform/spec.md), [research.md](file:///d:/RealStemProof/specs/marketplace-platform/research.md), [data-model.md](file:///d:/RealStemProof/specs/marketplace-platform/data-model.md), [checkout-v2-1.md](file:///d:/RealStemProof/specs/marketplace-platform/contracts/checkout-v2-1.md), [marketplace-api.md](file:///d:/RealStemProof/specs/marketplace-platform/contracts/marketplace-api.md), [quickstart.md](file:///d:/RealStemProof/specs/marketplace-platform/quickstart.md)

**Tests**: Automated tests are required across contract, Rust, Vitest (`signing`, `replay`, `service`), Playwright (`browser`), and live Testnet rehearsal boundaries. All deterministic tests must contain zero skipped cases, zero live secrets, and run cleanly from a fresh checkout per `scripts/test.ps1`.

**Organization**: Tasks are grouped by user story (`US1`–`US8`) so each increment can be implemented and verified independently on `main`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Eligible to run in parallel (different files, no incomplete dependencies)
- **[Story]**: User story mapping (`[US1]` through `[US8]`; omitted on Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Verify baseline toolchain, offline caches, and disposable local database testing setup before touching contract or application code.

- [X] T001 Verify pinned Rust 1.93, wasm-bindgen 0.2.130, Node 24, pnpm 10.22.0, and Stellar CLI 30.0.1 prerequisites via `scripts/check-tools.ps1`
- [X] T002 [P] Audit current v2 checkout contract hash, WASM bindings, and fixture manifest integrity in `scripts/build.ps1` and `fixtures/index.json`
- [X] T003 [P] Create reusable disposable PostgreSQL 17 cluster bootstrap helper for backend tests in `apps/workspace-service/test/pg-harness.ts`
- [X] T004 [P] Add deterministic multi-format audio sample generators (44.1 kHz stereo and 60s/120s canonical mono WAVs) for automated tests in `tests/setup/audio-fixtures.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Upgrade the Soroban v2.1 contract (self-owned stem support), Rust 120s audio/packaging/verification bounds, Testnet contract deployment, additive Postgres DDL, single-use SEP-53 mutation auth, and single-wallet Testnet session support.

**CRITICAL**: Complete this phase before implementing user stories US1–US8.

- [X] T005 Update self-owned slot validation (`payee == payer` requires `min_price == 0 && price == 0`, `paid_count >= 1`, `total > 0`, distinct `source` across all 3 slots) in `contracts/checkout/src/validate.rs`
- [X] T006 Skip redundant `sac.transfer` when `x.payee == *payer` while preserving `Settled` marker and paid transfers in `contracts/checkout/src/settle.rs`
- [X] T007 Update Soroban contract unit tests covering 1 or 2 self-owned slots, 3-self-slot rejection, and atomic 3rd-transfer rollback in `contracts/checkout/src/test_validation.rs` and `contracts/checkout/src/test_atomicity.rs`
- [X] T008 Raise canonical PCM frame cap from 30s (`1,440,000`) to 120s (`5,760,000`) and adjust size limits across `crates/audio/src/pcm.rs` and `crates/package/src/limits.rs`
- [X] T009 [P] Mirror v2.1 self-owned slot rules in `crates/package/src/grant.rs` (`public()` and `validate()`) and `crates/verification/src/identity.rs` (`order()`)
- [X] T010 [P] Update `crates/verification/src/envelope.rs`, `crates/verification/src/settlement.rs`, and `crates/verification/src/transfers.rs` to verify `paid_count + 1` events and non-self SAC sub-invocations
- [X] T011 Update `packages/stellar/src/build.ts`, `packages/stellar/src/inspect.ts`, `packages/stellar/src/simulate.ts`, and `packages/stellar/src/reconstruct.ts` for zero-transfer self-owned slots
- [X] T012 Compile `contracts/checkout`, deploy v2.1 `Checkout` contract to Stellar Testnet, update `TESTNET_IDENTITY` in `packages/stellar/src/identity.ts`, and regenerate bindings via `scripts/build-bindings.ps1`
- [X] T013 Regenerate bundled v2.1 Testnet demo fixtures (`fixtures/masters/*`, `fixtures/receipts/*`, `fixtures/trust/policy.json`, `fixtures/tampered/*`, `fixtures/index.json`) and update `scripts/check-fixtures.ps1`
- [X] T014 Create strictly additive PostgreSQL schema extensions (`catalog_stems` discovery/lifecycle columns, `120s` frame constraint, `item_payouts`, `musician_profiles`, `action_nonces`, `review_links`, `review_versions`, `review_comments`) in `apps/workspace-service/src/marketplace-schema.sql`
- [X] T015 [P] Implement single-use 5-minute SEP-53 wallet challenge creation, consumption, and Ed25519 signature verification (`POST /api/v2/auth/nonce`) in `apps/workspace-service/src/authNonce.ts`
- [X] T016 [P] Implement single-account browser-local non-extractable Testnet Session Wallet with on-demand Friendbot funding (`WalletId = 'session'`) in `packages/stellar/src/sessionWallet.ts` and wire into `packages/stellar/src/wallet.ts`
- [X] T017 Update `apps/workspace-service/src/index.ts` and `apps/workspace-service/src/catalog.ts` startup to apply `marketplace-schema.sql` additively without altering or deleting existing rows in `.env`
- [X] T018 Verify Phase 2 foundation passes `pnpm typecheck`, `pnpm test:cargo`, and `pnpm test:signing`

**Checkpoint**: Soroban v2.1 contract, 120s Rust engine, additive Postgres schema, SEP-53 challenge auth, and single-account Testnet Session Wallet ready.

---

## Phase 3: User Story 1 - Self-Owned Stems, Non-Destructive Mixing, and Instant Judge Wallet (Priority: P1) · MVP

**Goal**: Enable one user or judge to activate a 1-click Testnet wallet, combine a self-published stem with two paid external stems, swap stems without losing edits on other tracks, and complete atomic Testnet checkout.

**Independent Test**: Activate the 1-click Testnet wallet, publish a drum stem, load it into Studio with two paid stems, modify bass gain and keys trim, swap keys for another keys stem, confirm bass gain and drum edits stay intact, and settle on Testnet paying only the two external musicians.

### Tests for User Story 1

- [X] T019 [P] [US1] Add unit tests verifying self-owned slot zero-stroop encoding, 3-self-slot rejection, and non-destructive track merge in `tests/signing/self-owned-checkout.test.ts`
- [X] T020 [P] [US1] Add E2E Playwright test for 1-click Testnet Session Wallet activation, non-destructive slot swap, and self-owned checkout review in `tests/e2e/studio-self-owned.spec.ts`

### Implementation for User Story 1

- [X] T021 [P] [US1] Add non-destructive `replaceTrack(arrangement, slot, nextFrames)` helper preserving untouched slots in `apps/studio/src/orders/project.ts`
- [X] T022 [P] [US1] Update `apps/studio/src/catalog/rules.ts` and `apps/studio/src/catalog/api.ts` so `payee === wallet.account` slots price at `0` stroops while requiring at least 1 external paid slot
- [X] T023 [US1] Refactor `apps/studio/src/wallet/WalletContext.tsx` and wallet bar UI to support 1-click auto-funded `sessionWallet` alongside Freighter/Varial, xBull, LOBSTR, Hana, and Albedo
- [X] T024 [US1] Update `apps/studio/src/StudioWorkspace.tsx` to preserve existing `Arrangement` edits on untouched slots when swapping any stem
- [X] T025 [US1] Update `apps/studio/src/StudioWorkspace.tsx` payout ledger and Soroban checkout builder (`apps/studio/src/catalog/payment.ts`) to display `0 XLM (Your stem)` for self-owned slots and submit external transfers atomically
- [X] T026 [US1] Update `apps/studio/src/catalog/Delivery.tsx` to display zero-transfer self-owned stem status cleanly alongside settled external musician balance deltas
- [X] T027 [US1] Update `apps/studio/src/PublishStem.tsx` post-publish `Open in Studio` flow so a musician can immediately license their own stem alongside external catalog stems
- [X] T028 [US1] Verify US1 tests pass via `pnpm test:signing` and `pnpm test:browser`

**Checkpoint**: One judge can go from zero extensions -> Publish -> Studio -> Live Testnet Settlement without hitting self-payment blocks or losing mix edits.

---

## Phase 4: User Story 2 - Music Marketplace and Discovery Experience (Priority: P1)

**Goal**: Replace raw dropdowns with a full Music Marketplace supporting instrument/genre/BPM/key/price/permission filtering, inline audio auditioning, musician profiles, local favorites/collections, and 1-click Add to Studio.

**Independent Test**: Open `#marketplace`, filter Bass stems by BPM range, key, max price, and allowed edit permissions, preview audio inline, view a musician profile modal/drawer, save stems to Favorites and a custom collection, and click Add to Studio to load a stem into its slot.

### Tests for User Story 2

- [X] T029 [P] [US2] Add backend query filter tests (`slot`, `genre`, `bpmMin/Max`, `key`, `priceMax`, `flags`, `payee`, `q`) and musician profile endpoint tests in `tests/service/marketplace-catalog.test.ts`
- [X] T030 [P] [US2] Add E2E Playwright test for Marketplace filtering, inline preview playback, musician profile view, favorites/collections persistence, and Add to Studio in `tests/e2e/marketplace.spec.ts`

### Implementation for User Story 2

- [X] T031 [P] [US2] Extend `GET /api/v2/stems` with filter query parameters and add `GET /api/v2/musicians/:wallet` in `apps/workspace-service/src/catalog.ts`
- [X] T032 [P] [US2] Enrich `fixtures/catalog.json` seeded stems with realistic `genre`, `bpm`, `musicalKey`, `energy`, and `tags` metadata and ensure `seedDefaultStems()` populates them cleanly
- [X] T033 [P] [US2] Update `apps/studio/src/catalog/api.ts` with typed `StemFilter`, `searchStems()`, and `getMusicianProfile()` client methods
- [X] T034 [P] [US2] Implement Dexie/localStorage persistence for Favorites and named Stem Collections in `apps/studio/src/marketplace/favorites.ts`
- [X] T035 [US2] Build `apps/studio/src/marketplace/MusicianProfile.tsx` displaying musician bio, genres, total active listings, sales count, and inline playable catalog
- [X] T036 [US2] Build `apps/studio/src/marketplace/Marketplace.tsx` with search/filter bar (instrument, genre, BPM range, musical key, max XLM, required permissions), stem cards, inline audio preview player, favorite/collection toggles, and 1-click Add to Studio
- [X] T037 [US2] Update `packages/ui/src/Journey.tsx` and `apps/verifier/src/main.tsx` navigation and hash routing to expose `Marketplace` (`#marketplace`), `Studio` (`#studio`), `Publish` (`#publish`), `Dashboard` (`#dashboard`), `Verify` (`#verify`), and `Demo` (`#listen`)
- [X] T038 [US2] Wire `#marketplace` route and query-param Studio handoff (`?stem=<id>` / pending slot merge) inside `apps/studio/src/App.tsx` and `apps/studio/src/StudioWorkspace.tsx`
- [X] T039 [US2] Style Marketplace grid, filter controls, permission badges, and inline transport using existing StemProof tokens in `apps/studio/src/catalog/catalog.css`
- [X] T040 [US2] Verify US2 tests pass via `pnpm test:service` and `pnpm test:browser`

**Checkpoint**: Producers can discover, filter, audition, bookmark, inspect musician catalogs, and send stems directly into Studio.

---

## Phase 5: User Story 3 - Intelligent Musical and Legal Compatibility (Priority: P1)

**Goal**: Analyze uploaded audio locally for BPM, key, and energy; rank companion stems by combined musical and signed permission compatibility; and suggest 1-click legal/musical swaps whenever an edit violates a stem's signed grant.

**Independent Test**: Upload a WAV on `#publish` and confirm pre-filled BPM/Key estimates; in `#studio` adjust gain on a gain-locked Bass stem to trigger a conflict alert showing ranked compatible Bass stems with match percentages, and click Swap to resolve the conflict in 1 click without altering Drums or Keys.

### Tests for User Story 3

- [X] T041 [P] [US3] Add unit tests for deterministic BPM autocorrelation, Krumhansl-Schmuckler key + Camelot conversion, and joint musical/legal compatibility scoring in `tests/signing/compatibility.test.ts`
- [X] T042 [P] [US3] Add E2E Playwright test for publish-time BPM/key pre-fill and Studio 1-click conflict replacement preserving untouched tracks in `tests/e2e/compatibility.spec.ts`

### Implementation for User Story 3

- [X] T043 [P] [US3] Implement deterministic local DSP analyzer (onset-strength BPM `60..180`, chromagram key + Camelot code, RMS energy) in `apps/studio/src/catalog/audioAnalysis.ts`
- [X] T044 [P] [US3] Implement musical + legal compatibility scorer (`scoreCandidate()`, `rankCompanions()`, `findConflictReplacements()`) in `apps/studio/src/catalog/compatibility.ts`
- [X] T045 [US3] Update `apps/studio/src/PublishStem.tsx` to run `analyzeAudio()` on normalized PCM, pre-fill editable Genre, BPM, Musical Key, and Tags fields, and submit them in `POST /api/v2/stems`
- [X] T046 [US3] Update `apps/workspace-service/src/catalog.ts` (`POST /api/v2/stems`) to validate optional `genre`, `bpm`, `musicalKey`, `energy`, and `tags` fields
- [X] T047 [US3] Add Studio Companion Recommendations rail inside `apps/studio/src/StudioWorkspace.tsx` showing match percentage, tempo/key fit notes, and permission status for unselected or alternative stems
- [X] T048 [US3] Add inline 1-click **Swap to Compatible Stem** banner in `apps/studio/src/StudioWorkspace.tsx` whenever `blocked(selected, mix)` flags a permission violation, preserving all edits on the other two slots
- [X] T049 [US3] Add styling for compatibility score pills, conflict recovery cards, and musical tags in `apps/studio/src/catalog/catalog.css`
- [X] T050 [US3] Verify US3 tests pass via `pnpm test:signing` and `pnpm test:browser`

**Checkpoint**: StemProof recommends musically and legally compatible stems and resolves permission conflicts in 1 click without losing mix state.

---

## Phase 6: User Story 4 - Musician Earnings and Listing Dashboard (Priority: P1)

**Goal**: Provide a Musician Dashboard showing total XLM earnings, sales history with Stellar transaction links, best-selling stems, active vs. unlisted listings, unlisting from future sales, and republishing updated terms while preserving prior licenses.

**Independent Test**: Purchase a mix containing Musician A's stem, open `#dashboard` under Musician A's wallet, confirm total XLM earned and the Stellar tx row appear, unlist the stem, confirm new buyers cannot check it out, and verify the prior buyer's WAV still passes offline verification.

### Tests for User Story 4

- [X] T051 [P] [US4] Add backend tests for `item_payouts` persistence, `GET /api/v2/musicians/:wallet/dashboard`, wallet-signed `POST /api/v2/stems/:id/unlist`, and rejecting new orders on unlisted stems in `tests/service/musician-dashboard.test.ts`
- [X] T052 [P] [US4] Add E2E Playwright test for Musician Dashboard analytics, listing unlist, republish replacement flow, and preserved historical order verification in `tests/e2e/musician-dashboard.spec.ts`

### Implementation for User Story 4

- [X] T053 [P] [US4] Persist `item_payouts` JSONB (`slot`, `stemId`, `payee`, `priceStroops`) inside `POST /api/v2/orders` and reject checkouts referencing unlisted (`active = false`) stems in `apps/workspace-service/src/catalog.ts`
- [X] T054 [P] [US4] Add `GET /api/v2/musicians/:wallet/dashboard`, SEP-53-authenticated `POST /api/v2/stems/:id/unlist`, and `PUT /api/v2/musicians/:wallet` endpoints in `apps/workspace-service/src/catalog.ts`
- [X] T055 [P] [US4] Add typed Dashboard, Unlist, and Profile update client methods (`getDashboard()`, `unlistStem()`, `updateMusicianProfile()`) in `apps/studio/src/catalog/api.ts`
- [X] T056 [US4] Update `apps/studio/src/PublishStem.tsx` to accept optional `?replaces=<stemId>` pre-filling existing metadata/audio so musicians can publish updated prices/permissions cleanly
- [X] T057 [US4] Build `apps/studio/src/dashboard/MusicianDashboard.tsx` displaying total XLM earned, best-selling stems, sales history table with Stellar Expert links, profile editor, active/unlisted listings, **Unlist**, and **Publish Updated Version** actions
- [X] T058 [US4] Wire `#dashboard` route into `apps/studio/src/App.tsx` and update `packages/ui/src/Journey.tsx`
- [X] T059 [US4] Style Dashboard KPI bands, sales ledger table, and listing status badges in `apps/studio/src/catalog/catalog.css`
- [X] T060 [US4] Verify US4 tests pass via `pnpm test:service` and `pnpm test:browser`

**Checkpoint**: Musicians can track real Stellar payouts, manage profile/listings, unlist stems, and update terms safely without breaking sold licenses.

---

## Phase 7: User Story 5 - Protected Lossless Originals and Public Previews (Priority: P1)

**Goal**: Protect musicians' lossless studio originals behind verified on-chain Stellar settlement (or publisher auth) while serving timing-accurate protected public previews for browsing and pre-purchase Studio mixing.

**Independent Test**: Request `GET /api/v2/stems/:id/original` without settlement and verify `403`; play `GET /api/v2/stems/:id/preview` publicly; settle an order on Testnet and verify Studio automatically retrieves the lossless originals and exports a bit-exact WAV that passes offline verification.

### Tests for User Story 5

- [X] T061 [P] [US5] Add unit/service tests for deterministic preview audio synthesis, `403` denial on unpurchased `/original`, `200` access for publisher wallet, and `200` access for Soroban-settled buyer in `tests/service/protected-originals.test.ts`
- [X] T062 [P] [US5] Add E2E Playwright test verifying Studio loads `/preview` pre-checkout and fetches `/original` post-settlement before signing and exporting the licensed WAV in `tests/e2e/protected-originals.spec.ts`

### Implementation for User Story 5

- [X] T063 [P] [US5] Implement deterministic preview WAV synthesizer (`synthesizePreviewWav()` applying low-pass filtering + periodic subtle tone marker with exact frame count preservation) in `apps/workspace-service/src/previewAudio.ts`
- [X] T064 [US5] Update `POST /api/v2/stems` and `seedDefaultStems()` in `apps/workspace-service/src/catalog.ts` to store private lossless audio at `catalog/<id>.wav` and public preview audio at `previews/<id>.wav`
- [X] T065 [US5] Add public `GET /api/v2/stems/:id/preview` and SEP-53 + Soroban-settlement-gated `GET /api/v2/stems/:id/original` (verifying `license_orders` or live RPC `settled()` + `source_digest` integrity) in `apps/workspace-service/src/catalog.ts`
- [X] T066 [US5] Update `apps/studio/src/catalog/api.ts` to load `/preview` for Marketplace and pre-checkout Studio mixing, and fetch authenticated `/original` (verifying PCM SHA-256 against `grant.source`) after settlement
- [X] T067 [US5] Update `apps/studio/src/StudioWorkspace.tsx` and `apps/studio/src/catalog/Delivery.tsx` so post-settlement WAV rendering and Edition signing automatically upgrade preview buffers to verified lossless originals
- [X] T068 [US5] Add a clear badge in `apps/studio/src/StudioWorkspace.tsx` distinguishing **Audition Preview** (pre-checkout) from **Verified Lossless Master** (post-settlement)
- [X] T069 [US5] Ensure `apps/workspace-service/src/catalog.ts` blocks `/api/v2/stems/:id/audio` from ever returning unwatermarked lossless originals (redirect or serve preview only)
- [X] T070 [US5] Verify US5 tests pass via `pnpm test:service` and `pnpm test:browser`

**Checkpoint**: Unpaid users only ever receive protected previews; settled buyers and publishers get verified lossless masters.

---

## Phase 8: User Story 6 - Producer Workspace: Saved Projects, Version History, and Library (Priority: P2)

**Goal**: Provide automatic Studio draft recovery, saved named projects with multiple mix versions, version history restore/compare, project duplication, purchased license library, expiration reminders, and 1-click re-licensing.

**Independent Test**: Edit a named project in Studio, reload the page and confirm draft recovery; save two mix versions, duplicate the project, open Purchased Library to inspect an active license and expiration reminder, and start an additional campaign license with 1 click.

### Tests for User Story 6

- [X] T071 [P] [US6] Add Dexie IndexedDB unit tests covering v2 schema upgrade preserving existing orders, debounced draft autosave, mix version snapshots, duplication, and expiration classification in `tests/replay/producer-workspace.test.ts`
- [X] T072 [P] [US6] Add E2E Playwright test for reload draft recovery, saving/restoring multiple mix versions, project duplication, and Purchased Library re-licensing in `tests/e2e/producer-workspace.spec.ts`

### Implementation for User Story 6

- [X] T073 [P] [US6] Upgrade `StudioDB` to Dexie `version(2)` adding `projects`, `mixVersions`, `favorites`, and `collections` tables without altering `orders` or `proofs` in `apps/studio/src/orders/db.ts`
- [X] T074 [P] [US6] Implement project CRUD, debounced autosave, version snapshotting, project duplication, and license expiration reminder helpers in `apps/studio/src/workspace/store.ts`
- [X] T075 [US6] Build `apps/studio/src/workspace/ProjectManager.tsx` for switching saved projects, creating/restoring/comparing mix versions, and duplicating projects
- [X] T076 [US6] Build `apps/studio/src/workspace/PurchasedLibrary.tsx` listing settled orders, stem details, signed license window countdowns (active / expiring soon / expired), WAV re-export, and 1-click **License Again for New Campaign / Dates**
- [X] T077 [US6] Integrate automatic draft restoration on load, debounced autosave, Project Manager drawer, and Purchased Library tab into `apps/studio/src/StudioWorkspace.tsx`
- [X] T078 [US6] Wire `#library` and `#projects` hashes cleanly in `apps/studio/src/App.tsx` and `packages/ui/src/Journey.tsx`
- [X] T079 [US6] Style version history timeline, expiration reminder badges, and Purchased Library cards in `apps/studio/src/catalog/catalog.css`
- [X] T080 [US6] Verify US6 tests pass via `pnpm test:replay` and `pnpm test:browser`

**Checkpoint**: Producers never lose work on reload and can manage versions, projects, and recurring commercial re-licensing effortlessly.

---

## Phase 9: User Story 7 - Private Client Review Links (Priority: P2)

**Goal**: Allow producers to generate private, expiring, revocable client review links so zero-account clients can stream and compare versions, leave timestamped comments, submit approvals or change requests, inspect authorized licensing proof, and download deliverables.

**Independent Test**: Share a 2-version review link from Studio, open `/#review/<token>` in a clean unauthenticated Playwright context, play both versions, post a timestamped comment at `0:04`, approve Version 2, download the authorized WAV + review kit, and revoke the link from Studio verifying future access fails with `410`.

### Tests for User Story 7

- [X] T081 [P] [US7] Add backend security and API tests for capability token hashing, version audio streaming, timestamped comments, approval/change-request decisions, deliverable download gating, expiry, and revocation in `tests/service/client-reviews.test.ts`
- [X] T082 [P] [US7] Add E2E Playwright test for zero-account Client Review flow (version A/B playback, timestamped comment, approval, authorized download, and link revocation) in `tests/e2e/client-review.spec.ts`

### Implementation for User Story 7

- [X] T083 [P] [US7] Implement review link backend routes (`POST /api/v2/reviews`, `GET /api/v2/reviews`, `GET /api/v2/reviews/:token`, `GET /api/v2/reviews/:token/versions/:versionId/audio`, `POST /api/v2/reviews/:token/comments`, `POST /api/v2/reviews/:token/decision`, `GET /api/v2/reviews/:token/deliverable`, `POST /api/v2/reviews/:id/revoke`) in `apps/workspace-service/src/reviews.ts`
- [X] T084 [US7] Mount `reviews` routes in `apps/workspace-service/src/index.ts` and configure R2 cleanup of expired review objects in background retention pruning
- [X] T085 [P] [US7] Add typed review link client methods (`createReviewLink()`, `listProducerReviews()`, `revokeReviewLink()`, `fetchReview()`, `postComment()`, `submitDecision()`) in `apps/studio/src/catalog/api.ts`
- [X] T086 [US7] Build Producer **Share Client Review Link** dialog and live client feedback panel inside `apps/studio/src/workspace/ReviewShareModal.tsx` and integrate into `apps/studio/src/StudioWorkspace.tsx`
- [X] T087 [US7] Build zero-account `apps/verifier/src/ClientReview.tsx` (`#review/<token>`) with multi-version audio player, timestamped comment composer and jump-to-time list, Approve / Request Changes form, authorized license verification summary, and deliverable / offline kit download buttons
- [X] T088 [US7] Wire `#review/<token>` hash routing into `apps/verifier/src/main.tsx` and `apps/verifier/src/Workspace.tsx` without requiring `WalletProvider` or any login
- [X] T089 [US7] Add Vercel rewrite / CSP support if needed in `scripts/package-vercel.mjs` (verify `/#review/<token>` works cleanly on static SPA root)
- [X] T090 [US7] Style Client Review timeline, comment markers, and approval controls consistently with `apps/verifier/src/style.css`
- [X] T091 [US7] Add offline verification deep-link (`Verify Deliverable in Offline Verifier`) from `ClientReview.tsx` into `apps/verifier/src/Review.tsx`
- [X] T092 [US7] Verify US7 tests pass via `pnpm test:service` and `pnpm test:browser`

**Checkpoint**: Clients can review, comment on, approve, verify, and download deliverables with zero accounts or wallets.

---

## Phase 10: User Story 8 - Production-Quality Audio Support (Priority: P2)

**Goal**: Support commercial-length stems and mixes up to 120 seconds at lossless 48 kHz 16-bit PCM, import WAV/FLAC/AIFF/MP3/OGG with deterministic canonical normalization, and display peak dBFS, loudness, and clipping warnings while keeping offline verification exact.

**Independent Test**: Upload a 45s stereo 44.1 kHz FLAC/WAV on Publish, verify canonical lossless conversion and loudness/peak readout, mix a 60s–120s arrangement in Studio, export/sign the WAV, and confirm deterministic offline pass in both browser WASM and native CLI.

### Tests for User Story 8

- [X] T093 [P] [US8] Add Rust unit/parity tests verifying 60s and 120s (`5,760,000` frames) mix reproduction, packaging, and failure on `> 5,760,000` frames in `tests/parity/long-audio.test.ts` and `crates/audio/src/pcm.rs`
- [X] T094 [P] [US8] Add E2E Playwright test verifying multi-format audio normalization (`wav`/`ogg`/`mp3` or valid container decoding), peak/clipping warning UI, and 60s Studio rendering in `tests/e2e/production-audio.spec.ts`

### Implementation for User Story 8

- [X] T095 [US8] Expand `apps/studio/src/catalog/audioConvert.ts` to accept `.wav`, `.flac`, `.aiff`, `.mp3`, and `.ogg` up to 128 MiB, preserve bit-exact 48 kHz 16-bit mono PCM WAVs, normalize other inputs up to 120s, and compute peak dBFS, integrated RMS/LUFS estimate, and clipping flag (`>= -0.3 dBFS`)
- [X] T096 [US8] Update `apps/studio/src/PublishStem.tsx` file dropzone, conversion summary, and peak/loudness meter readout
- [X] T097 [US8] Add real-time master peak/clipping readout to `apps/studio/src/timeline/Transport.tsx` and `apps/studio/src/timeline/Studio.tsx`
- [X] T098 [US8] Enforce 24 MiB per stem request and preview, 96 MiB per private delivery, and 240 MiB per streamed review request. Verify multipart storage, cleanup and offline download.
- [X] T099 [US8] Verify WASM linear memory and worker performance for 120s mixes in `apps/studio/src/audio/renderWorker.ts` and `tests/bench/offline.ts`
- [X] T100 [US8] Verify US8 tests pass via `pnpm test:cargo`, `pnpm test:replay`, and `pnpm test:browser`

**T098 verification**: A 120s stereo master with three mono stems contains 57,600,000 bytes before headers and proof. The private delivery ceiling is 96 MiB. CI publishes three full-length stems and checks their audition alongside a 60 MiB historical replay. Use the opt-in Testnet long review to verify a newly signed full-length purchase. See [workspace checks](../../apps/workspace-service/README.md).

**Checkpoint**: Studio and Offline Verifier support full commercial-length mixes up to 120 seconds with production audio format ingestion and level metering.

---

## Phase 11: Polish, Visual Craft QA, Documentation, and Final CI Verification

**Purpose**: Ensure cohesive editorial UI craft across desktop and mobile, update documentation and deployment scripts, rehearse end-to-end on live Stellar Testnet, and pass every CI gate.

- [ ] T101 [P] Update `apps/verifier/src/landing/Landing.tsx` and `apps/verifier/src/landing/chapters.ts` to showcase the Marketplace, Compatibility Engine, Studio, Publish, and Offline Verifier clearly with zero emojis
- [ ] T102 [P] Audit all new views (`Marketplace.tsx`, `MusicianProfile.tsx`, `MusicianDashboard.tsx`, `StudioWorkspace.tsx`, `PublishStem.tsx`, `ProjectManager.tsx`, `PurchasedLibrary.tsx`, `ClientReview.tsx`) against `d:\RealStemProof\.agents\skills\impeccable\SKILL.md` at `1280px` desktop and `390px` mobile viewports and fix any layout/contrast/accessibility issues
- [ ] T103 [P] Verify `tests/e2e/accessibility.spec.ts` covers keyboard navigation, ARIA landmarks, focus restoration, and zero horizontal overflow at 390px across all new routes
- [ ] T104 [P] Update `scripts/package-vercel.mjs`, `scripts/package-heroku.mjs`, and `.github/workflows/deploy.yml` if any new route/header rules are required (preserving `/api/v2/*` and `/v1/receipts/*` rewrites)
- [ ] T105 [P] Update `README.md`, `docs/operations/vercel-heroku.md`, `docs/release/deployments.md`, and `docs/release/transactions.md` with v2.1 contract ID, Trust assumptions, Marketplace/Studio/Dashboard/Review walkthrough, and zero emojis
- [ ] T106 Replace `apps/workspace-service/test/catalog.live.mjs` with `apps/workspace-service/test/marketplace.live.mjs` exercising 1-click Testnet wallet -> Publish Stem -> Marketplace Filter & Preview -> Compatibility Conflict Swap -> Self-Owned + 2 Paid Stems Checkout -> Stellar-Gated Lossless Download -> Signed WAV Offline Pass -> Client Review Link Feedback & Approval
- [ ] T107 Run live Testnet rehearsal (`node apps/workspace-service/test/marketplace.live.mjs`) against an isolated disposable PostgreSQL 17 cluster and record verified tx hashes, balance deltas, and offline pass in `docs/acceptance/marketplace.md`
- [ ] T108 Run full `pnpm typecheck` and `pnpm build` and confirm `scripts/check-dist.ps1`, `scripts/check-fixtures.ps1`, and `scripts/check-enrollment.ps1` exit `0`
- [ ] T109 Run full `pnpm test` (`cargo`, `vitest`, `signing`, `replay`, `service`, `browser`) and confirm 100% pass with 0 skipped and 0 flaky tests
- [ ] T110 Run `pnpm demo -Check -Port 5307` and inspect `git status` to confirm no production database deletions, no emojis, and clean `main`-only workspace

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup):** Starts immediately.
- **Phase 2 (Foundational):** Depends on Phase 1. **Blocks all user stories (US1–US8).**
- **Phase 3 (US1 · MVP):** Depends on Phase 2. Fixes self-owned stems, non-destructive slot replacement, and 1-click Testnet Session Wallet.
- **Phase 4 (US2 — Marketplace):** Depends on Phase 2 (and integrates smoothly with US1's Studio handoff).
- **Phase 5 (US3 — Compatibility Engine):** Depends on Phase 2 + US2 metadata (`genre`, `bpm`, `musicalKey`, `energy`) and US1's non-destructive slot swap.
- **Phase 6 (US4 — Musician Dashboard):** Depends on Phase 2 (`item_payouts`, `action_nonces`, `active` column). Can run in parallel with US2/US3 after Phase 2.
- **Phase 7 (US5 — Protected Originals & Previews):** Depends on Phase 2 (`catalog_stems` preview key + SEP-53 auth). Can run in parallel with US4/US6.
- **Phase 8 (US6 — Producer Workspace):** Depends on Phase 2 + US1 Studio state (`StudioWorkspace.tsx`, `db.ts`).
- **Phase 9 (US7 — Client Review Links):** Depends on Phase 2 (`review_links` tables + `action_nonces`) and integrates with US6 saved mix versions.
- **Phase 10 (US8 — Production Audio Support):** Depends on Phase 2 (`5,760,000` frames limit in Rust). Can be verified across Publish, Studio, and Verifier once earlier UI surfaces are wired.
- **Phase 11 (Polish & Final CI):** Depends on completion of all selected user stories.

### Parallel Execution Examples

- **Within Phase 2 (Foundational):** `T009`, `T010`, `T015`, `T016` operate on distinct crates/packages/files and can execute in parallel once `T005`–`T008` settle the v2.1 struct fields.
- **Within Phase 4 (US2):** `T031` (backend filters), `T032` (seeded catalog JSON), `T033` (client API), and `T034` (favorites store) have no file overlap and can run in parallel.
- **Within Phase 5 (US3):** `T043` (`audioAnalysis.ts`) and `T044` (`compatibility.ts`) are independent pure modules and can be developed + tested (`T041`) in parallel.
- **Cross-Story Parallelism:** After Phase 2 + Phase 3 (MVP), one track can implement **US4 (Musician Dashboard)** while another implements **US5 (Protected Originals)** and another implements **US2/US3 (Marketplace & Compatibility)**.

### Suggested MVP Scope

- **Hackathon MVP Cut (`T001`–`T050`):** Phases 1, 2, 3 (US1), 4 (US2), and 5 (US3) deliver the complete 1-click Testnet Wallet + Self-Owned Stems + Non-Destructive Mixing + Music Marketplace + Intelligent Musical & Legal Compatibility loop.
- **Full Platform Completion (`T051`–`T110`):** Adds Musician Earnings Dashboard (US4), Protected Lossless Originals (US5), Producer Workspace & Version History (US6), Private Client Review Links (US7), 120s Multi-Format Audio (US8), and full CI + Live Testnet rehearsal.

---

## Format Validation Checklist

- [x] Every task uses strict `- [ ] T### [P?] [USn?] Description with exact file path` format
- [x] Setup, Foundational, and Polish tasks omit `[USn]` story labels; all User Story tasks include `[US1]`–`[US8]`
- [x] Every User Story phase includes independent test criteria and automated test tasks
- [x] Zero emojis anywhere in this file
