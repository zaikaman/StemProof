# Outside Checks and Dependency Triage

Audit date: **2027-01-01** · Repository: `zaikaman/StemProof` (`main`)

This document records reproducible results from external static/security checks (**CoinFabrik Scout**, **GitHub CodeQL**, **`cargo-audit`**, **`pnpm audit`**, and **Kani**) and explicitly justifies every non-standard Rust dependency pin and local Cargo patch in this workspace.

---

## 1. Summary

| Check | Version / Source | Result | Blocking findings |
| --- | --- | --- | --- |
| `cargo-audit` | `0.23.0` (RustSec DB `55fbfd28e673c42dbf029e5ad0271f8b8c68d22f`, updated `2026-12-29T23:50:06+01:00`, 1,711 advisories, 269 locked deps) | 0 vulnerabilities, 2 unmaintained warnings | 0 |
| `pnpm audit` | pnpm `10.22.0` (`pnpm-lock.yaml`) | 0 info, 0 low, 0 moderate, 0 high, 0 critical | 0 |
| CoinFabrik Scout | `coinfabrik/scout:0.3.19` (Soroban SDK 30 detectors, `nightly-2025-09-18`) | 52 findings across 3 contracts (21 Critical, 19 Medium, 0 Minor, 12 Enhancement); all triaged below | 0 true security defects |
| GitHub CodeQL | [`.github/workflows/codeql.yml`](../.github/workflows/codeql.yml) (`github/codeql-action` `v4.39.7`, `536ab0cf...`, bundle `v2.27.7` for Rust) | Active on `main` (commit `8e1d5466...`, run `53130125742`): `actions` 0, `javascript-typescript` 12, `rust` 28 (40 triaged; 92 prior alerts auto-fixed). 31 dismissed on GitHub (27 `used in tests`, 4 `false positive`); 9 fixed locally awaiting push and re-scan | 0 true security defects (9 awaiting re-scan) |
| Kani + CBMC | `kani 0.69.0` / `CBMC 6.11.0` (`scripts/verify-kani-mutations.mjs --docker`) | 8/8 baseline proofs verified, 8/8 negative mutations killed | 0 |
| Proptest depth | `contracts/checkout/src/test_generated.rs` | `ProptestConfig::with_cases(256)` (raised from `8`) | 0 |
| Doc-to-chain check | `scripts/verify-doc-claims.mjs --check --online` | 21/21 offline check groups + live Testnet WASM & 13/13 tx check passed | 0 |

---

## 2. Explicit Justifications: Pinned Pre-Release Verifier and Patched Crates

### 2.1 `ultrahonk_soroban_verifier =0.2.0-beta.1`

- **Location:** **Not** in the root workspace `Cargo.lock` or any active StemProof checkout crate. It appears solely in [`scripts/confidential/stellar-contracts.lock`](../scripts/confidential/stellar-contracts.lock#L3197-L3203) (crates.io checksum `9b9678e96bc63ef9084af665814724ad38965b16745e0b2708b0ff9ae7606ea9`, depends only on `soroban-sdk 30.0.0`).
- **Build site:** [`scripts/confidential/build.ps1`](../scripts/confidential/build.ps1#L20-L23) rebuilds OpenZeppelin's `stellar-contracts` fork (pinned commit `9a9aacefd1a1c4fd4f2210abbfd5a8095f1be00b`, archive SHA-256 `581728E9C1A30F1F1B63E00CE2B6F9D1B0B5428E84E169C53A2F5DE124B28B63`) for three Testnet-only ERC-7984 token pilot contracts:
  - `confidential-verifier-example`: `7DCB46FF2B6FFE1EAEB2AD9CBDDC0B9F6A3AA267F6FDDBE4EAF9F8A612214766`
  - `confidential-auditor-example`: `617A1CECCD66893CFD4619DAA07F9AA5B61E1E241646D3A778CAADEC75325BAF`
  - `confidential-compliant-token-example`: `4CFD2301A9B90EC56E52867A5B078A97FDCC2B7201AFC25D5ED8B23CC7A4198E`
- **Why `=0.2.0-beta.1` instead of upstream's git dependency:** Upstream OpenZeppelin `packages/confidential/Cargo.toml` pinned `version = "0.1.1", git = "https://github.com/NethermindEth/rs-soroban-ultrahonk", rev = "1b40928cf90a696bfe7b7f6883690c4e3cac3b98"`. Replacing that git dependency with exact crates.io version `=0.2.0-beta.1` provides a checksum-locked registry artifact compatible with `soroban-sdk 30.0.0` (eliminating unversioned git resolution while reproducing the deployed Testnet token contract hashes).
- **Risk boundary and separation:**
  - `ultrahonk_soroban_verifier =0.2.0-beta.1` is pre-release and **has no independent security audit**; it implements **non-ZK UltraHonk** as disclosed in [`docs/acceptance/erc7984-confidential.md`](acceptance/erc7984-confidential.md) and [`docs/threats.md`](threats.md).
  - Absence of plaintext event amounts does not establish full witness privacy; both wallets, timing, fees, and order links stay public, and token auditors hold protocol decryption access.
  - StemProof's active `checkout_v4` mode-2 **compliance proof** does **not** use `ultrahonk_soroban_verifier`; it uses StemProof's own pinned BN254 PLONK verifier ([`circuits/private-terms/plonk/verifier.rs`](../circuits/private-terms/plonk/verifier.rs), [`contracts/arrangement/src/plonk.rs`](../contracts/arrangement/src/plonk.rs)).
  - **Exit criterion:** Do not deploy real value against the ERC-7984 pilot token until a stable, independently audited verifier release replaces `=0.2.0-beta.1` and the token contracts are redeployed and re-pinned.

### 2.2 Patched crates in `Cargo.toml` (`third-party/soroban-sdk-30.0.0`, `third-party/soroban-env-host-30.0.1`)

Root [`Cargo.toml`](../Cargo.toml#L44-L46) overrides two crates via `[patch.crates-io]`:

| Patched crate | Upstream revision | Crates.io archive SHA-256 | Why patched |
| --- | --- | --- | --- |
| `third-party/soroban-sdk-30.0.0` | `stellar/rs-soroban-sdk@414dd7d` | `80af0935fffbfbc58a2ea9ff69ad2922fbc7f5253748f5d8b00803837d6c0bc5` | Upstream SDK native `testutils` required `ed25519-dalek` 2.x (even in SDK 30.1.0), blocking resolution of `curve25519-dalek` 5.1.0 for `RUSTSEC-2026-0620`. |
| `third-party/soroban-env-host-30.0.1` | `stellar/rs-soroban-env@59925c1` | `e361f8e5c2fab8dd3a9e268330fbf1056555ee2df9016def15f69ef0089aebf9` | Upstream host required the legacy ECDSA/curve stack (`crypto-bigint 0.5.5`, `curve25519-dalek 4.1.3`), triggering `RUSTSEC-2026-0387` and `RUSTSEC-2026-0620`. |

- **Exact changes verified against [`third-party/SOROBAN.md`](../third-party/SOROBAN.md):**
  - Manifests select `ed25519-dalek 3.0.0`, `curve25519-dalek 5.1.0`, `ecdsa 0.17.0`, `elliptic-curve 0.14.1`, `k256 0.14.0`, `p256 0.14.0`, and `sec1 0.8.0`, resolving `crypto-bigint 0.7.12` in `Cargo.lock`.
  - `third-party/soroban-sdk-30.0.0` library source is **unchanged** from upstream.
  - `third-party/soroban-env-host-30.0.1/src/crypto/mod.rs` adapts to `EcdsaCurve` and `to_sec1_point` / `from_sec1_bytes`.
  - `third-party/soroban-env-host-30.0.1/src/builtin_contracts/testutils.rs` passes 32 bytes from the existing test PRNG to `SigningKey::from_bytes`.
- **Blast radius:** `soroban-env-host` is a native **test-host** dependency only; it is never compiled into `wasm32v1-none` contract bytecode and does not alter Stellar network validators. All deployed contract WASM pins remain verified bit-for-bit by [`scripts/build-contract.ps1`](../scripts/build-contract.ps1) (`4ed0eae9...`, `eb70f7c8...`, `0be385d3...`, `c3887ef4...`).
- **Regression guard:** [`scripts/open-advisories.json`](../scripts/open-advisories.json) retains `RUSTSEC-2026-0387` (`crypto-bigint@0.5.5`) and `RUSTSEC-2026-0620` (`curve25519-dalek@4.1.3`) so any lockfile downgrade fails security CI even during advisory outages.
- **Retirement plan:** Once Stellar publishes compatible `soroban-sdk` and `soroban-env-host` releases using `ed25519-dalek 3` and `crypto-bigint 0.7+`, remove both `[patch.crates-io]` entries and `third-party/soroban-*` directories together, refresh `Cargo.lock`, re-check `cargo tree --workspace --locked -i crypto-bigint` and `curve25519-dalek`, and re-run `node scripts/security.mjs --release`, `scripts/build-contract.ps1 -Check`, `pnpm quality`, and both mutation suites.

---

## 3. `cargo-audit` and `pnpm audit` Triage

Executed locally on 2026-12-30 with `cargo-audit 0.23.0` (`cargo-audit audit --file Cargo.lock --json`) and `pnpm audit --json`:

- **Vulnerabilities:** `0` in `Cargo.lock` (269 locked dependencies checked against 1,711 advisories); `0` in `pnpm-lock.yaml` across all severities (`info`/`low`/`moderate`/`high`/`critical`).
- **Resolved prior advisories verified via `cargo tree --workspace --locked -i`:**
  - `crypto-bigint` resolves exclusively to `v0.7.12` (fixes `RUSTSEC-2026-0387`).
  - `curve25519-dalek` resolves exclusively to `v5.1.0` (fixes `RUSTSEC-2026-0620`).
  - `ed25519-dalek` resolves exclusively to `v3.0.0`.
- **Informational `unmaintained` warnings (non-vulnerability):**

| Advisory | Crate | Dependency trace | Disposition |
| --- | --- | --- | --- |
| `RUSTSEC-2026-0543` | `chrono 0.4.46` | Listed as an optional dependency of `serde_with 3.25.0` (via `soroban-ledger-snapshot 30.0.0` and `stellar-xdr 30.0.0`). `cargo tree --workspace --locked --target all -i chrono` returns empty — the feature is **not activated** for any workspace crate or target. | Accepted (inactive optional lockfile edge; disappears when upstream `serde_with` drops `chrono` feature). |
| `RUSTSEC-2024-0436` | `paste 1.0.15` (proc-macro) | Transitive compile-time macro via `ark-ff 0.5.0` (`ark-bls12-381`/`ark-bn254`/`ark-ec`/`ark-grumpkin`/`ark-poly`) and `wasmi_core 0.13.0` -> `soroban-wasmi 29.0.0` -> `soroban-env-common`/`soroban-env-host` (`soroban-sdk 30.0.0`, `stemproof-verification`). | Accepted (compile-time proc-macro only; no runtime memory-safety or execution surface; upstream ecosystem migration pending in `ark-ff` and `soroban-wasmi`). |

---

## 4. CoinFabrik Scout `0.3.19` Triage

### 4.1 Execution notes (reproducing cleanly)

Running the official `coinfabrik/scout:0.3.19` Docker image (`nightly-2025-09-18`, `rustc 1.92.0-nightly`) required three ephemeral container-only workarounds (repository files untouched):

1. `cargo-scout-audit/build.rs` runs an unlocked `cargo install --force dylint-link`, which currently resolves `cargo-platform@0.3.5` (requires `rustc 1.97`). Patched the ephemeral container's `build.rs` to return `Ok(())` when `/usr/local/cargo/bin/dylint-link` already exists.
2. Exported `CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback` so `dylint`'s temporary driver crate selects a `cargo-platform` compatible with `rustc 1.92.0-nightly`.
3. Overrode `rust-version = "1.92"` in the ephemeral `/tmp/ws/Cargo.toml` tarball copy so Scout's bundled `nightly-2025-09-18` could analyze contracts whose workspace MSRV is `1.93`.

### 4.2 Counts per contract

| Contract | Status | Critical | Medium | Minor | Enhancement | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `stemproof_checkout` | Analyzed | 3 | 1 | 0 | 2 | 6 |
| `stemproof_smart_account` | Analyzed | 2 | 1 | 0 | 3 | 6 |
| `stemproof_arrangement_checkout` (`--features plonk`) | Analyzed | 16 | 17 | 0 | 7 | 40 |
| **Total** | | **21** | **19** | **0** | **12** | **52** |

### 4.3 Finding-by-finding triage

| Detector | Count (C/M/E) | Locations | Disposition and evidence |
| --- | --- | --- | --- |
| `integer_overflow_or_underflow` | 21 (21/0/0) | `checkout/src/hash.rs:73-74`, `checkout/src/validate.rs:34`, `smart-account/src/policy.rs:133`, `smart-account/src/webauthn.rs:21`, `arrangement/src/hash.rs:81-82,110-111`, `arrangement/src/pq_registry.rs:95-96`, `arrangement/src/validate.rs:45,69`, `arrangement/src/plonk.rs:84,107`, `arrangement/src/zk.rs:35,223`, `circuits/private-terms/plonk/verifier.rs:40,70,79` | **False positive / bounded.** Five hits are bitwise `&` / `!` expressions flagged by Scout 0.3.19 (`validate.rs:34,45,69`, `policy.rs:133`, `webauthn.rs:21`). Six hits are hex-encoding loops over fixed 32-byte SHA-256 digests into `[0u8; 64]` (`i` in `0..32`, so `2 * i + 1 <= 63`). Ten hits are constant-bounded offsets on length-checked buffers (`1220`-byte PLONK proof, `1088`-byte `VK` with `offset` in `[512, 640]`, `0..9`/`0..15`/`0..5` arrays, `i` in `[0, 16]` on 32-byte digest). Release profile sets `overflow-checks = true` + `panic = "abort"`. Real monetary accumulation uses `checked_add` and is formally verified by Kani. |
| `unsafe_unwrap` | 5 (0/5/0) | `verifier.rs:31,40`, `plonk.rs:48,68,84`, `zk.rs:35` | **False positive (invariant-guarded).** Every `try_into().unwrap()` converts a statically fixed-width slice (`32`, `64`, or `128` bytes) after explicit buffer-length checks (`b.len() != SIZE`, `inputs.len() == 288`, `proof.len() == 768`, `VK.len() == 1088`). No untrusted input can trigger a length panic. |
| `avoid_vec_map_input` | 4 (0/4/0) | `checkout/src/lib.rs:31`, `arrangement/src/lib.rs:136,167,168` | **Mitigated.** `items` (`Vec<StandingItem>` / `Vec<StandingItemV4>`) is strictly validated before any write or transfer (`len == 3` or `1..=16`, slot order, unique source/payee, flags, price, window, Ed25519/ML-DSA-44 signatures). `inline_pq_keys` is only indexed via validated `inline_pq_index` with SHA-256 `key_id` equality and Ed25519 wallet binding signature (`pq_registry::verify_item_pq`). |
| `unsafe_map_get` | 3 (0/3/0) | `smart-account/src/policy.rs:127`, `arrangement/src/zk.rs:183,187` | **False positive.** All three `Map::get` calls return `Option` and propagate absence via `.ok_or(INVALID)?` with no panic path. |
| `dos_unexpected_revert_with_storage` | 3 (0/3/0) | `arrangement/src/migrate.rs:120`, `arrangement/src/plonk.rs:77`, `arrangement/src/validate.rs:95` | **False positive.** Scout flags `Vec::push_back` on local in-memory `soroban_sdk::Vec` values, not persistent storage vectors (`migrate::initialize` deploys `1..=8` members once at `__constructor`; `plonk.rs` pushes 17 fixed G1 points; `validate::items_v4` is bounded to `1..=16`). |
| `dos_unbounded_operation` | 1 (0/1/0) | `arrangement/src/migrate.rs:113` | **False positive (bounded).** Loop runs `for index in 0..count` inside `__constructor`, immediately guarded by `if first == second \|\| !(1..=8).contains(&count) { return Err(DENIED); }` at line 106. |
| `dynamic_storage` | 1 (0/1/0) | `arrangement/src/migrate.rs:130` | **Accepted (bounded).** `Key::FleetMembers` stores at most 8 `Address` entries once during `__constructor` (never appended after init). |
| `init_instead_of_constructor` | 1 (0/1/0) | `arrangement/src/migrate.rs:66` | **False positive.** `migrate::initialize` is an internal helper called solely by `Checkout::__constructor` (`contracts/arrangement/src/lib.rs:53-65`). |
| `soroban_version` | 3 (0/0/3) | `checkout/src/lib.rs:1`, `smart-account/src/lib.rs:1`, `arrangement/src/lib.rs:1` | **Accepted.** Contracts pin `soroban-sdk = "=30.0.0"` matching Protocol 30 and deployed Testnet WASM pins. Upgrading changes bytecode hashes and requires a governed redeployment. |
| `storage_change_events` | 9 (0/0/9) | `checkout::checkout`, `smart-account::{add_delegate,revoke_delegate}`, `arrangement::{register_zk_vk,checkout_v4,register_pq_key,checkout,migrate_fleet,advance_schema}` | **7 false positives + 2 accepted enhancements.** Scout only inspects the top-level method body and misses `#[contractevent] ... .publish(...)` calls inside helper paths: `Settled` (`checkout::checkout` and `arrangement::checkout`), `SettledV4` (`checkout_v4`), `ZkVkRegistered` (`register_zk_vk`), `PqKeyRegistered` (`register_pq_key`), `DelegateAdded` (`add_delegate`), and `DelegateRevoked` (`revoke_delegate`). Only `advance_schema` and `migrate_fleet` do not emit custom events (low-impact observability note for a future non-pinned v5 upgrade; cannot patch live Testnet contract bytecode without breaking pinned hashes). |

---

## 5. GitHub CodeQL Status and Triage

Queried directly via `gh api` on 2027-01-01 against `main` commit `8e1d54666f399ef280d419a7b2208395006a3be7` (workflow run `53130125742`, [`.github/workflows/codeql.yml`](../.github/workflows/codeql.yml)):

- **Latest completed analyses:**
  - `/language:actions` (analysis `2526302568`): `0` alerts.
  - `/language:javascript-typescript` (analysis `2526305784`): `12` alerts.
  - `/language:rust` (analysis `2526314887`): `28` alerts.
- **Historical fixed alerts:** `92` alerts already auto-fixed by prior commits (`47` `rust/hard-coded-cryptographic-value` after isolating `third-party/`, `17` `js/file-access-to-http`, `10` `js/http-to-file-access`, `9` `js/missing-origin-check`, `6` `js/file-system-race`, `2` `js/incomplete-url-substring-sanitization`, `1` `rust/cleartext-logging`).
- **Triage of the 40 open alerts (27 critical, 13 high) on commit `8e1d5466...`:**

| Alerts | Severity | Rule | Location | Disposition and evidence |
| --- | --- | --- | --- | --- |
| `#56`–`#63` (8) | Critical | `rust/hard-coded-cryptographic-value` | `contracts/arrangement/src/test_migrate.rs:316,390,430,509,534,568,587,596` | **Dismissed on GitHub (`used in tests`).** Deterministic Soroban classic-account auth entry `nonce: i64` values passed to `approval(...)` to test governance quorum, replay rejection, and rollback invariants. |
| `#64`–`#74` (11) | Critical | `rust/hard-coded-cryptographic-value` | `contracts/smart-account/src/test.rs:270,288,307,333,352,369,391,428,487,547,604` | **Dismissed on GitHub (`used in tests`).** Sequential delegate `nonce: u64` values (`0` and `1`) passed to `sign_delegate(...)`; contract enforces exact ordering starting at `0`. |
| `#86`–`#88` (3) | Critical | `rust/hard-coded-cryptographic-value` | `contracts/smart-account/src/test.rs:198,206,505` | **Dismissed on GitHub (`used in tests`).** Fixed WebAuthn challenge `nonce: [u8; 32]` values testing replay rejection and account expiry. |
| `#75`–`#79` (5) | Critical | `rust/hard-coded-cryptographic-value` | `crates/verification/tests/delegation.rs:188,295,339,552,753` | **Dismissed on GitHub (`used in tests`).** Deterministic Soroban auth credential `nonce: i64` values (`1` and `7`) testing v1/v2 delegation and passkey verification. |
| `#1`–`#3` (3) | High | `js/insufficient-password-hash` | `apps/workspace-service/src/agentReceipt.ts:75`, `catalogTrust.ts:61,80` | **Dismissed on GitHub (`false positive`).** SHA-256 hashes public `stemproof/policy/2` JSON (containing Stellar's public `networkPassphrase`) to derive a content-addressed `policyId`, not a password hash. |
| `#4` (1) | High | `js/insufficient-password-hash` | `tests/bench/real-stems.mjs:27` | **Dismissed on GitHub (`false positive`) + fixed locally.** Stellar defines `networkId = SHA-256(networkPassphrase)` for the public string. Updated locally to reuse `NETWORKS.testnet.networkId` from `packages/stellar/src/identity.ts`. |
| `#8`–`#13` (6) | High | `js/clear-text-storage-of-sensitive-data` | `apps/studio/src/catalog/ConfidentialCheckout.test.tsx:58,69,81,118,173,196` | **Fixed locally (awaiting push & CodeQL re-scan).** Test stored public `tx` hash tainted by calling `reviewConfidential(receipt)`. Now reads public `orderId`/`payer`/`payee` from `purchase` and derives `tx` from `bundle.transactions` via `findSettlementTxHash` (`packages/stellar/src/confidentialFixture.test-support.ts`), while keeping an assertion against `reviewConfidential(receipt)`. |
| `#6` (1) | High | `js/incomplete-sanitization` | `tests/signing/receipt-client.test.ts:32` | **Fixed locally (awaiting push & CodeQL re-scan).** Replaced `.replace('{', '{"state":"available",')` (intended to build a duplicate-key JSON test fixture) with explicit `'{"state":"available",' + JSON.stringify(pending).slice(1)`. |
| `#5` (1) | High | `js/xss-through-dom` | `apps/studio/src/catalog/PublishRecording.tsx:368` | **Fixed locally (awaiting push & CodeQL re-scan).** Added `isSameOriginBlobUrl` (`protocol === 'blob:'`, exact `window.location.origin` match, and `https?://` or `null/` pathname guard) plus explicit audio MIME `Blob` wrapping and revoke-on-failure inside `useRecordingPreparation.ts` and `PublishRecording.tsx`, covered by `useRecordingPreparation.test.tsx`. If CodeQL still traces `e.target.files[0]` across `URL.createObjectURL` after push, dismiss as `false positive` citing `useRecordingPreparation.ts`. |
| `#55` (1) | High | `rust/cleartext-logging` | `crates/cli/src/main.rs:232` | **Fixed locally (awaiting push & CodeQL re-scan).** `println!("{result}")` prints public CLI JSON output only; `verify::confidential` writes its own report and returns early. Separated early-returning report subcommands (`decision`, `verify-compliance`, `verify-confidential`, `verify`, `package`) outside the `let result = ...` expression so `verify::confidential` is structurally isolated. |

- **Current GitHub API state (2027-01-01, prior to committing/pushing local fixes):** `31` alerts dismissed (`27` `used in tests`, `4` `false positive`), `9` alerts still open on GitHub (`#5`, `#6`, `#8`–`#13`, `#55`) until the local fixes are committed, pushed to `main`, and re-scanned by CodeQL.
- **No contract redeployment required:** Zero CodeQL alerts occurred in deployed Soroban contract production sources (`contracts/*/src/*.rs` excluding `test*.rs`); deployed WASM hashes remain unchanged.
- **Compensating static/security CI coverage in [`.github/workflows/verify.yml`](../.github/workflows/verify.yml):**
  - `oxlint` (JS/TS error checks), `tsc --noEmit` across root and workspaces, `cargo fmt --check`, `cargo clippy --offline --locked --workspace --all-targets -- -D warnings`.
  - `node scripts/security.mjs` (`cargo-audit 0.23.0`, `pnpm audit`, `gitleaks 8.30.1` full git history + diff scans).
  - `cargo-mutants` (22 Rust shards) and `stryker` (7 TypeScript shards).
  - `node scripts/verify-doc-claims.mjs --check` + drift unit tests.
  - Kani formal verification (`scripts/verify-kani-mutations.mjs`, 8 proofs + 8 negative mutations) run locally via Docker (`stemproof-kani:0.69.0`).

---

## 6. Related Verification Scripts

- **Proptest depth:** `contracts/checkout/src/test_generated.rs` runs `ProptestConfig::with_cases(256)` for both `stemproof-checkout` (fixed 3 items) and `stemproof-arrangement-checkout` (1..=16 items), with `EnvTestConfig { capture_snapshot_at_drop: false }` during generated cases and `opt-level = 2` on `ed25519-dalek`, `curve25519-dalek`, and `soroban-env-host` in `[profile.test]`.
- **Kani proofs (8/8 verified, 8/8 negative mutations killed):**
  - `stemproof-package`: `payout_sum_conservation`, `self_owned_paid_count_equivalence`, `fee_and_bounds_overflow_safety`, `private_offer_and_flag_boundaries` (`crates/package/src/kani_proofs.rs`).
  - `stemproof-verification`: `exact_asset_and_mux_routing`, `campaign_scope_rejection`, `smart_account_budget_overflow_and_cap` (`crates/verification/src/kani_proofs.rs`).
  - `stemproof-checkout`: `order_id_replay_rejection` (`contracts/checkout/src/kani_proofs.rs`).
  - Re-run: `pnpm verify:kani` (uses native `cargo kani` when available, otherwise Docker `stemproof-kani:0.69.0`).
- **Doc-to-chain claim verifier:** `pnpm verify:docs` (offline, CI-enforced) and `node scripts/verify-doc-claims.mjs --online` (read-only Horizon + Soroban RPC cross-check).
