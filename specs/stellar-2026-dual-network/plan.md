# Implementation Plan: StemProof 2026 Stellar Capabilities and Dual-Network Platform

**Branch**: `main` (all work stays on main) | **Date**: 2026-12-25 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/stellar-2026-dual-network/spec.md`, design artifacts [research.md](research.md), [data-model.md](data-model.md), [checkout-v4.md](contracts/checkout-v4.md), [dual-network-api.md](contracts/dual-network-api.md), [offline-evidence-v4.md](contracts/offline-evidence-v4.md), and [quickstart.md](quickstart.md).
**Supersedes / Absorbs**: [specs/dual-network/plan.md](../dual-network/plan.md) (retained in repo as historical reference).

## Baseline Status (Reconciled 2026-12-26)

- **Committed (`0758a33`, `caac780`, `a25bfcc`, `6782934`, `c364deb`, `acbf5ca`)**: Phases 1, 2, and 3 (Gate A) are complete — unified identity/transport registry, migration runner, separated schema/seeds, `environment_identity`, `feePolicy.ts`, SEP-53 v2 auth, `checkout_intents`, recovery UI, fee-bump & time-bound equality parity, and live Testnet Gate A verification (tx `7086dafa49d03f5af42dd6dc0050e190565d97064e824f4b2358baea07ad3ffd`, ledger `6440277`).
- **Uncommitted in working tree (Phase 4 / `US3` complete)**: `T028`-`T049` completed — `testnet-p30-20261226-v4-pq` enrolled in `packages/stellar/src/deployment.ts` (`CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K`, ledger `6440619`), `/api/v4/pq-keys` fixed in `workspace.ts`, `pqTx.ts` / `pqSigning.ts` / interactive `PqKeyDialog` / backup export-import / self-test / PDF & CLI summary / `PqKeyStatus.test.tsx` / `tests/e2e/pq-hybrid.spec.ts` / live Testnet `checkout_v4` rehearsal (`d00a65a4...`, `docs/acceptance/cap87-pq.md`).
- **Remaining phases (with all 10 audit gaps closed)**: `US4`-`US9` and `US2` plus Phase 12 now explicitly include startup `migrations/runner.ts` wiring (`T050`), `reconstruct.ts` + `envelope.rs` `checkout_v4`/`SettledV4` support (`T051`), `scripts/build-contract.ps1` multi-contract ABI pins & TS bindings (`T052`, `T071`), `catalog.ts` & `permissions.ts` v4 column wiring (`T057`, `T093`), `.sporder`/`.spmix`/recut/library propagation (`T063`), Dexie v5 migration safety (`T073`), Mainnet infra provisioning & demo isolation (`T127`, `T130`), standalone offline HTML + demo snapshot rebuilds (`T133`), Developer Portal/SDK v4 vectors (`T134`), and license/audit updates (`T135`). Total: **`141` tasks (`49` done, `92` open)**.

## Summary

Deliver a production-ready, crash-safe dual-network StemProof platform (isolated Testnet and Mainnet origins, databases, buckets, collectors, credentials, and real-money consent) unified with all 8 natural 2026 Stellar capabilities:
1. **Gate A — Crash-Safe Payment Recovery (`US1`)**: Durable pre-send `checkout_intents` + idempotent `PUT /v1/receipts/{profile}/{hash}` barrier, settlement-only WASM recovery, fee-bump wrapper support, and Stellar Core time-bound parity.
2. **Gates B–F — Dual-Network Isolation & Real-Money Consent (`US2`)**: Separate Vercel projects, Heroku apps, Postgres 17 databases, Cloudflare R2 buckets, receipt collectors, immutable identity registry, per-network fee policies, scoped SEP-53 v2 challenges, and manual Mainnet promotion/rollback gates.
3. **Protocol 30 `CAP-87` Hybrid `Ed25519 + ML-DSA-44` (`US3`)**: Content-addressed immutable on-chain PQ key registry (`Key::PqKey(owner, sha256(pk))`) + deduplicated `inline_pq_keys` fallback for unfunded `CAP-0073` musicians, FIPS 204 context separation, browser WASM `ml-dsa 0.1.3` signing bound via wallet SEP-53 cert, binary `PQKG`/`PQSG` evidence packing (JSON `< 128 KiB`), and `checkout-costs.mjs` resource gates across `1, 2, 3, 4, 8, 16` licenses.
4. **Multi-Asset USDC SAC & Protocol 30 `CAP-84` `W`-Addresses (`US4`)**: Allowlisted single-asset-per-order settlement (native XLM + USDC SAC; fresh `G`-account creation strictly native XLM) and muxed contract treasury payout routing preserving `payeeMuxId`.
5. **Protocol 27 `CAP-0071` Delegated Auth & Passkey Smart Accounts (`US5`)**: Dedicated `contracts/smart-account/` enforcing `secp256r1` passkey root auth, cumulative campaign spend caps, expiry, contract allowlists, and revocable address-bound delegates verified offline.
6. **AI Agent `x402` / MPP Procurement for Supervisor (`US6`)**: HTTP 402 payment-challenge middleware bounded by `CAP-0071` campaign caps, mandatory `@stemproof/verify` exit-0 acceptance gate, and explicit human approval for private offers and rights changes.
7. **OpenZeppelin Confidential Tokens ERC-7984 (`US7`)**: Encrypted private-offer payout amounts with scoped auditor/client view keys stored in binary `CONF` evidence sections and verified offline (`Pass` / `Unknown` / `Fail`).
8. **Protocol 25 X-Ray ZK Compliance (`CAP-74` BN254 / `CAP-75` Poseidon) (`US8`)**: Groth16 circuit proving price-floor satisfaction, permitted edit flags, and campaign-brief commitment match without disclosing plaintext negotiated fees or brand identity.
9. **Protocol 28 Adapter Governed Fleet Upgrades (`CAP-85` / `CAP-86`) (`US9`)**: Multi-party governed atomic fleet upgrade and persistent-storage migration preserving historical `Key::Order` markers, `Key::PqKey` entries, and dated offline policy verification.

## Technical Context

**Language/Version**: Rust 1.93.0 (Edition 2024, `wasm32v1-none` Soroban + `wasm32-unknown-unknown` browser WASM), TypeScript 7.0.2, Node.js 24.x, pnpm 10.22.0
**Primary Dependencies**: `soroban-sdk = 30.0.0`, `soroban-env-host = 30.0.1`, `ml-dsa = 0.1.3` (already locked in `Cargo.lock`), `stellar-xdr = 30.0.0`, `externalize-core` (pinned rev), `ed25519-dalek` 3, `sha2` 0.11, `wasm-bindgen` 0.2.130, `stellar-cli` 30.0.1, `@stellar/stellar-sdk` 17.4.0, `@creit.tech/stellar-wallets-kit` 2.8.0, Hono + Zod + `postgres` + `@aws-sdk/client-s3`, React 19 + Vite 8 + Dexie 4, OpenZeppelin Stellar Confidential Tokens (ERC-7984, Oct 2026 audited release)
**Storage**: Two isolated PostgreSQL 17 databases (additive migrations `002`–`006`), two isolated private Cloudflare R2 buckets, two isolated `receipt_jobs` stores (Postgres / SQLite), browser Dexie v3 IndexedDB (network-partitioned)
**Testing**: `cargo test --workspace --locked --offline`, `node scripts/checkout-costs.mjs`, Vitest 5.1.2 (`signing`, `replay`, `service`), Playwright 1.66.0 (`browser`), `scripts/check-sdk.mjs`, disposable dual-stack isolation suite, `scripts/test-testnet.ps1`, rendered UI review (`320`/`390`/`768`/`1440 px` light/dark)
**Target Platform**: Desktop/mobile Chromium, standalone offline HTML (`verifier.html`, `studio-offline.html`), Windows x64 CLI (`dist/stemproof.exe`), two Vercel static projects (`.vercel.app`), two Heroku Node 24 API apps
**Performance Goals**: 16-license hybrid PQ tx `~62.7 KB` registry-backed / `~83.6 KB` worst-case inline (`<= 132,096 B` limit); CPU `~51.0M` (`<= 100M` test host / `400M` live); memory `+460 KB` (`<= 40 MiB`); JSON manifests `< 128 KiB`
**Constraints**: `CARGO_NET_OFFLINE=true`, zero destructive changes to `.env` Testnet database, Mainnet writes disabled through Gates A–C, no secrets in browser builds or repo, zero emojis anywhere, `main` branch only
**Scale/Scope**: 9 prioritized user stories (4 P1, 3 P2, 2 P3), 12 implementation phases, absorbed dual-network Sections 1–12 & Gates A–F, plus 8 recommended 2026 Stellar capabilities

## Full Orbit Judging Criteria Alignment

| Criterion | Primary Gains | Risk & Mitigation |
| --- | --- | --- |
| Working product (30 pts, ties) | Gate A crash-safe recovery, dual-network isolation, tested clean-clone `pnpm demo` preserved | Protect existing Testnet baseline; gate all Mainnet writes behind B–F |
| Innovation (25 pts) | `CAP-87` hybrid PQ offline WAV proof, ERC-7984 confidential payouts with view keys, `CAP-74`/`75` ZK compliance, `CAP-0071` + `x402` bounded agent | Keep core v2/v3 replay untouched; ship each capability cleanly behind epoch flags |
| Market fit (25 pts) | USDC budgeting, CAP-84 label/PRO `W`-address routing, passkey campaign budgets, Supervisor procurement gate, confidential agency deals | Phased enablement; never hide fee/rights disclaimers or legal limits |
| Code quality (20 pts) | Automated `checkout-costs.mjs` limits across 1–16 licenses, exact `ml-dsa 0.1.3` parity, strict negative matrices, governed CAP-85/86 migrations | Document every trust boundary and run full CI/coverage/mutation gates |

## Constitution Check

*GATE: Evaluated pre-design and re-evaluated post-design.*

- **Correctness and explicit contracts**: **Pass.** `contracts/checkout-v4.md`, `dual-network-api.md`, and `offline-evidence-v4.md` define exact field types, SHA-256/FIPS-204 domain separation, error codes, monotonic state machines, and byte caps.
- **Tests as evidence**: **Pass.** Every user story includes contract, unit, parity, negative, and E2E verification tasks; zero skipped required tests; Gate A reproduces the recovery gap before fixing it.
- **Reproducibility and independent verification**: **Pass.** Offline verification stays 100% deterministic via shared Rust crates (`ml-dsa 0.1.3`, `externalize-core`, BN254 verifier) with explicit dated `stemproof/policy/2` snapshots independent of the producer's running service.
- **Maintainability through simplicity**: **Pass (with scoped Complexity Tracking below).** Reuses existing `ml-dsa 0.1.3` already locked in `Cargo.lock`, existing `contracts/arrangement` for v4, existing `apps/workspace-service` and `apps/receipt-service` codebases deployed once per environment, and existing `packages/ui` theme.
- **Safe handling of value and evidence**: **Pass.** Fail-closed pre-send registration, single active-payer lock, zero automatic resends, Mainnet disabled until Gates B–F, strict classic-account initial Mainnet baseline, no plaintext private terms/keys on-chain, human sign-off required for private offers/rights changes.

*Post-Design Re-Check*: **Pass.** All complexity additions are justified in Complexity Tracking below; zero unresolved exceptions remain.

## Release Gate Sequence (Testnet-First, Absorbs `specs/dual-network/plan.md`)

- **Gate A (Testnet Recovery Release)**: Close out `US1` (remaining R1-R7 items) and commit verified registry/transport work on the existing Testnet site.
- **Testnet 2026 Capability Waves (`US3`-`US9`)**: Build, benchmark (`checkout-costs.mjs` 1-16 gate), and verify all 2026 Stellar capabilities on Testnet first (`US3` -> `US4` -> `US5`/`US6` -> `US7` -> `US8` -> `US9`), freezing the final v4 contract ABI and `stemproof/policy/2` schema before any Mainnet deployment.
- **Gate B (Independent Environments — `US2`)**: Disposable dual-stack rehearsal (Postgres, R2, collector, Vercel/Heroku split, rollback) against the frozen v4 contract with Mainnet writes disabled.
- **Gate C (Public Read-Only Audit)**: Representative Mainnet public-ledger proof capacity (including PQ/Confidential/ZK payload sizes), validator quorum, wallet qualification, contract/security reviews, commercial hosting plan, and approved budget ceiling.
- **Gate D (Controlled Deployment)**: Explicit manual approval to upload and deploy the frozen Mainnet v4 contract once; independent readback; enroll immutable profile and bounded policy.
- **Gate E (Controlled Purchase)**: Smallest approved live purchases (3 payouts, private offer, self-owned slot, interruption/restart/recovery, CLI/WASM/SDK parity) with reconciled fees and deltas.
- **Gate F (General Availability)**: Resolve blockers, rehearse pause/drain, publish retention/support terms, expand incrementally.

## Project Structure

### Documentation (this feature)

```text
specs/stellar-2026-dual-network/
├── spec.md                              # Feature specification (US1-US9, FR-001..FR-045, SC-001..SC-013)
├── checklists/requirements.md           # Spec quality validation checklist
├── research.md                          # Resolved technical decisions & Protocol 30 math
├── data-model.md                        # Soroban v4 storage, additive Postgres 002-006, Dexie v3, binary tables
├── quickstart.md                        # Reproducible validation & rehearsal steps
├── contracts/
│   ├── checkout-v4.md                   # Soroban v4 + smart-account contract spec
│   ├── dual-network-api.md              # Capabilities, SEP-53 v2, intents, PQ, smart account, x402, confidential/ZK API
│   └── offline-evidence-v4.md           # Manifest v4, policy v2, review v2, binary sections, reason codes
├── plan.md                              # This implementation plan
└── tasks.md                             # Dependency-ordered executable checklist
```

### Source Code (repository root — existing + planned additions)

```text
contracts/
├── checkout/                            # Preserved v2.1 3-slot checkout (Testnet replay)
├── arrangement/src/                     # Extended to v4: pq_registry.rs, assets.rs, confidential.rs, zk.rs, migrate.rs
└── smart-account/                       # [NEW] CAP-0071 + secp256r1 campaign smart account contract

circuits/
└── private-terms/                       # [NEW] BN254 Groth16 + Poseidon compliance circuit & pinned VK

crates/
├── audio/src/                           # Existing deterministic PCM renderer & recipe
├── package/src/                         # Extended with pq_tables.rs (PQKG/PQSG), confidential.rs (CONF), zk_table.rs (ZKPF)
├── verification/src/                    # Extended with pq.rs, assets.rs, delegation.rs, confidential.rs, zk.rs, fee-bump envelope.rs
├── wasm/src/                            # studio.rs (verifyPublicSettlement done) + ml-dsa 0.1.3 browser signing [NEW]
└── cli/src/                             # Extended with --expected-network / --mainnet-only and v4 report fields

packages/
├── protocolLimits.ts                    # Generated byte limits incl. PQKG/PQSG/CONF/ZKPF
├── stellar/src/                         # identity/deployment/network (uncommitted), feePolicy.ts [NEW], smartAccountWallet.ts [NEW], pqKeys.ts [NEW]
└── ui/src/                              # Network badge/switcher, explorer.ts consolidation, receipt.ts v2

apps/
├── receipt-service/src/                 # Per-env profile allowlist, fair epoch scheduler, fee-bump capture.ts
├── workspace-service/src/
│   ├── migrations/                      # [NEW] 002..006 strictly additive SQL migrations separated from Testnet seeds
│   ├── agentPay.ts                      # [NEW] x402 / MPP HTTP 402 procurement middleware
│   └── (existing authNonce.ts, catalog.ts, config.ts, hostedReceipts.ts, permissions.ts, reviewEvidence.ts, supervisor.ts, webhooks.ts, workspace.ts)
├── studio/src/                          # Network switch, Mainnet consent, PQ key UX, USDC/W-address UX, smart accounts, Supervisor x402, confidential/ZK UX
└── verifier/src/                        # Expected-network gate, v4 findings (PQ, asset, muxed, delegation, confidential, ZK), PDF/SDK parity

sdk/                                     # Updated index.d.ts, report.d.ts, intake.mjs, receiver.mjs for v2 reports & expectedNetwork
scripts/                                 # build-contract.ps1 (v2/v4/smart-account), build-offline.ts, build-demo.ps1, checkout-costs.mjs, package-vercel.mjs, migrate-fleet.ps1 [NEW], assert-testnet.ps1, licenses.ps1
.github/workflows/                       # deploy.yml split (auto Testnet + manual gated Mainnet), verify.yml negative/isolation gates
tests/                                   # Parity, tampering, recovery, network-mixing, PQ, smart-account, x402, confidential, ZK, migration suites
```

**Structure Decision**: Reuse the existing pnpm/Cargo monorepo and add only `contracts/smart-account/` (account abstraction isolation) and `circuits/private-terms/` (ZK circuit reproducibility). Keep `contracts/checkout` and historical Testnet fixtures untouched.

## Complexity Tracking

| Addition | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| `contracts/smart-account/` | Isolated `CAP-0071` + `secp256r1` campaign budget & revocation rules (`US5`, `US6`) | Mixing custom `__check_auth` into `contracts/arrangement` conflates payout settlement with account custody and expands blast radius |
| `circuits/private-terms/` | Reproducible BN254 Groth16 + Poseidon compliance circuit (`US8`) | SHA-256 inside ZK circuits exceeds practical proving and verification budgets; off-chain attestations violate offline independence |
| OpenZeppelin ERC-7984 adapter | Hides private-offer payout amounts on-chain with auditor view keys (`US7`) | Custom cryptography is unaudited and higher risk than reusing OpenZeppelin's Oct 2026 audited implementation |
| `ml-dsa = "0.1.3"` in offline crates + WASM | Exact FIPS 204 parity between Soroban host, browser signing, CLI, and SDK (`US3`) | Pure-JS ML-DSA reimplementation risks divergence and side-channel bugs; `ml-dsa 0.1.3` is already locked in `Cargo.lock` |
| Dual Vercel + Heroku deployments | Physical isolation of Origins, CSP, Postgres, R2, collector queues, and rollback (`US2`) | Single multi-network deployment shares IndexedDB, failure domains, credentials, and CSP rules |
