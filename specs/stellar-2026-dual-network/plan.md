# Implementation Plan: StemProof 2026 on Stellar Testnet

**Branch**: `main` (all work stays on main) | **Date**: 2026-12-25 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/stellar-2026-dual-network/spec.md`, design artifacts [research.md](research.md), [data-model.md](data-model.md), [checkout-v4.md](contracts/checkout-v4.md), [dual-network-api.md](contracts/dual-network-api.md), [offline-evidence-v4.md](contracts/offline-evidence-v4.md), and [quickstart.md](quickstart.md).
**Scope**. Keep the existing Testnet site, service and data. All payments use test assets with no cash value. The directory and API filenames stay stable for existing links. This Testnet-only plan supersedes earlier deployment proposals.

## Baseline and remaining work

The [checklist](tasks.md) records Phases 1–10, including [Testnet recovery](../../docs/acceptance/gate-a-recovery.md) and the [fleet rehearsal](../../docs/operations/fleet-upgrades.md). These results cover their recorded revisions. Phase 11 checks the release candidate against each supported Testnet deployment. Phase 12 verifies the distribution and submission.

## Summary

1. **Recovery (US1)**. Persist checkout intent and receipt registration before sending. Recover a settled purchase once, including fee-bump wrappers and interrupted delivery.
2. **Testnet release (US2)**. Pin the approved network and deployments. Distinguish new activity from historical replay and local tests. Verify one payment to three musicians and the offline campaign decision.
3. **Protocol 30 `CAP-87` Hybrid `Ed25519 + ML-DSA-44` (`US3`)**: Content-addressed immutable on-chain PQ key registry (`Key::PqKey(owner, sha256(pk))`) + deduplicated `inline_pq_keys` fallback for unfunded `CAP-0073` musicians, FIPS 204 context separation, browser WASM `ml-dsa 0.1.3` signing bound via wallet SEP-53 cert, binary `PQKG`/`PQSG` evidence packing (JSON `< 128 KiB`), and `checkout-costs.mjs` resource gates across `1, 2, 3, 4, 8, 16` licenses.
4. **Multi-Asset USDC SAC & Protocol 30 `CAP-84` `W`-Addresses (`US4`)**: Allowlisted single-asset-per-order settlement (native XLM + USDC SAC; fresh `G`-account creation strictly native XLM) and muxed contract treasury payout routing preserving `payeeMuxId`.
5. **Protocol 27 `CAP-0071` Delegated Auth & Passkey Smart Accounts (`US5`)**: Dedicated `contracts/smart-account/` enforcing `secp256r1` passkey root auth, cumulative campaign spend caps, expiry, contract allowlists, and revocable address-bound delegates verified offline.
6. **AI Agent `x402` / MPP Procurement for Supervisor (`US6`)**: HTTP 402 payment-challenge middleware bounded by `CAP-0071` campaign caps, mandatory `@stemproof/verify` exit-0 acceptance gate, and explicit human approval for private offers and rights changes.
7. **OpenZeppelin Confidential Tokens ERC-7984 (`US7`)**: Encrypted private-offer payout amounts with scoped auditor/client view keys stored in binary `CONF` evidence sections and verified offline (`Pass` / `Unknown` / `Fail`).
8. **Protocol 25 X-Ray ZK Compliance (`CAP-74` BN254 / `CAP-75` Poseidon) (`US8`)**: Groth16 circuit proving price-floor satisfaction, permitted edit flags, and campaign-brief commitment match without disclosing plaintext negotiated fees or brand identity.
9. **Protocol 28 Adapter Governed Fleet Upgrades (`CAP-85` / `CAP-86`) (`US9`)**: Multi-party governed atomic fleet upgrade and persistent-storage migration preserving historical `Key::Order` markers, `Key::PqKey` entries, and dated offline policy verification.

## Technical Context

**Language/Version**: Rust 1.93.0 (Edition 2024, `wasm32v1-none` Soroban + `wasm32-unknown-unknown` browser WASM), TypeScript 7.0.2, Node.js 24.x, pnpm 10.22.0
**Primary Dependencies**: `soroban-sdk = 30.0.0`, `soroban-env-host = 30.0.1`, `ml-dsa = 0.1.3` (already locked in `Cargo.lock`), `stellar-xdr = 30.0.0`, `externalize-core` (pinned rev), `ed25519-dalek` 3, `sha2` 0.11, `wasm-bindgen` 0.2.130, `stellar-cli` 30.0.1, `@stellar/stellar-sdk` 17.4.0, `@creit.tech/stellar-wallets-kit` 2.8.0, Hono + Zod + `postgres` + `@aws-sdk/client-s3`, React 19 + Vite 8 + Dexie 4, [pinned confidential transfer implementation and review limits](../../docs/acceptance/zk-confidential.md)
**Storage**. Existing PostgreSQL 17, private R2 storage, receipt jobs and browser IndexedDB. Separate deployment identities and preserve historical orders. Use disposable storage for tests.
**Testing**: `cargo test --workspace --locked --offline`, `node scripts/checkout-costs.mjs`, Vitest 5.1.2 (`signing`, `replay`, `service`), Playwright 1.66.0 (`browser`), `scripts/check-sdk.mjs`, disposable Testnet identity and recovery checks, `scripts/test-testnet.ps1`, rendered UI review (`320`/`390`/`768`/`1440 px` light/dark)
**Target Platform**: Desktop/mobile Chromium, standalone offline HTML (`verifier.html`, `studio-offline.html`), Windows x64 CLI (`dist/stemproof.exe`), existing Vercel site and Heroku Node 24 API
**Performance Goals**: 16-license hybrid PQ tx `~62.7 KB` registry-backed / `~83.6 KB` worst-case inline (`<= 132,096 B` limit); CPU `~51.0M` (`<= 100M` test host / `400M` live); memory `+460 KB` (`<= 40 MiB`); JSON manifests `< 128 KiB`
**Constraints**: `CARGO_NET_OFFLINE=true`, zero destructive changes to `.env` Testnet database, Testnet-only signing and submission, no secrets in browser builds or repo, zero emojis anywhere, `main` branch only
**Scope**. Nine user stories, twelve numbered phases including a Phase 8.1 follow-up, and [eight Testnet capabilities](tasks.md#testnet-evidence).

## Full Orbit Judging Criteria Alignment

| Criterion | Primary Gains | Risk & Mitigation |
| --- | --- | --- |
| Working product (30 pts, ties) | Run `pnpm demo` from a clean checkout and trace one Testnet payment to three musicians. | Keep archived replay usable during network outages and label it as historical. |
| Innovation (25 pts) | Compare identical audio with two valid purchases. Switch the independent campaign brief offline and observe the verdict change. | Keep separate evidence for each [Testnet capability](tasks.md#testnet-evidence) and its deployment. |
| Market fit (25 pts) | Show an editor selecting the licensed file and exporting a client report. | Explain what the evidence establishes and keep private inputs out of shared reports. |
| Code quality (20 pts) | Reproduce failure, recovery, tampering, rollback and verifier parity checks. | Report the revision and test coverage behind each claim, including the [confidential payment](../../docs/acceptance/zk-confidential.md) and [compliance](../../docs/acceptance/zk-compliance.md) limitations. |

## Release sequence

1. **Preserve recovery**. Keep the Gate A Testnet fixtures and repeat interrupted delivery against the candidate before claiming current coverage.
2. **Verify the eight capabilities**. Use the [Phase 11 evidence table](tasks.md#testnet-evidence) and the matching contract, asset, policy and ledger interval for each. Keep the frozen v4 interface and dated policies for earlier purchases. Require explicit human approval for private offers and rights changes.
3. **Rehearse delivery**. Follow [the quickstart](quickstart.md). Reject unsupported targets, preserve the active payer lock and stop on missing evidence. A missing receipt must never trigger an automatic resend. Compare both historical masters offline and export the decision.
4. **Release on Testnet**. Finish Phase 12 on the same revision. Keep credentials out of browser bundles, preserve the existing origins and prove the documented demo works. State which items were verified live, replayed, tested locally or remain unverified.

## Project Structure

### Documentation (this feature)

```text
specs/stellar-2026-dual-network/
├── spec.md                              # Feature specification (US1-US9, FR-001..FR-045, SC-001..SC-014)
├── checklists/requirements.md           # Spec quality validation checklist
├── research.md                          # Resolved technical decisions & Protocol 30 math
├── data-model.md                        # Soroban v4 storage, additive Postgres migrations, Dexie, binary tables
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
└── cli/src/                             # Testnet policy checks and v4 report fields

packages/
├── protocolLimits.ts                    # Generated byte limits incl. PQKG/PQSG/CONF/ZKPF
├── stellar/src/                         # identity/deployment/network, feePolicy.ts [NEW], smartAccountWallet.ts [NEW], pqKeys.ts [NEW]
└── ui/src/                              # Testnet label, explorer.ts consolidation, receipt.ts v2

apps/
├── receipt-service/src/                 # Testnet profile allowlist, receipt capture, fee-bump capture.ts
├── workspace-service/src/
│   ├── migrations/                      # Existing strictly additive SQL migrations separated from Testnet seeds
│   ├── agentPay.ts                      # [NEW] x402 / MPP HTTP 402 procurement middleware
│   └── (existing authNonce.ts, catalog.ts, config.ts, hostedReceipts.ts, permissions.ts, reviewEvidence.ts, supervisor.ts, webhooks.ts, workspace.ts)
├── studio/src/                          # Testnet checkout, PQ key UX, USDC/W-address UX, smart accounts, Supervisor x402, confidential/ZK UX
└── verifier/src/                        # Testnet identity checks, v4 findings (PQ, asset, muxed, delegation, confidential, ZK), PDF/SDK parity

sdk/                                     # Updated index.d.ts, report.d.ts, intake.mjs, receiver.mjs for Testnet evidence reports
scripts/                                 # build-contract.ps1 (v2/v4/smart-account), build-offline.ts, build-demo.ps1, checkout-costs.mjs, package-vercel.mjs, migrate-fleet.ps1 [NEW], assert-testnet.ps1, licenses.ps1
.github/workflows/                       # Existing Testnet deploy.yml and verify.yml checks
tests/                                   # Parity, tampering, recovery, network-mixing, PQ, smart-account, x402, confidential, ZK, migration suites
```

**Structure Decision**: Reuse the existing pnpm/Cargo monorepo and add only `contracts/smart-account/` (account abstraction isolation) and `circuits/private-terms/` (ZK circuit reproducibility). Keep `contracts/checkout` and historical Testnet fixtures untouched.

## Complexity Tracking

| Addition | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| `contracts/smart-account/` | Isolated `CAP-0071` + `secp256r1` campaign budget & revocation rules (`US5`, `US6`) | Mixing custom `__check_auth` into `contracts/arrangement` conflates payout settlement with account custody and expands blast radius |
| `circuits/private-terms/` | Reproducible BN254 Groth16 + Poseidon compliance circuit (`US8`) | SHA-256 inside ZK circuits exceeds practical proving and verification budgets; off-chain attestations violate offline independence |
| OpenZeppelin ERC-7984 adapter | Confidential private offers on Testnet (US7) | The pinned implementation supports reproducible transfers. Its [review limitations](../../docs/acceptance/zk-confidential.md) must accompany the demonstration. |
| `ml-dsa = "0.1.3"` in offline crates + WASM | Exact FIPS 204 parity between Soroban host, browser signing, CLI, and SDK (`US3`) | Pure-JS ML-DSA reimplementation risks divergence and side-channel bugs; `ml-dsa 0.1.3` is already locked in `Cargo.lock` |
