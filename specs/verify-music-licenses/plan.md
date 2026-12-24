# Implementation plan • StemProof music licensing and offline verification

**Branch** `main` only · **Date** 2026-12-15 · **Input** [Feature specification](spec.md) · [Product idea](../../IDEA.md)

> Historical v1 implementation plan. The project has since added Marketplace, Studio, Dashboard and client review features. Use the [Marketplace Platform plan](../marketplace-platform/plan.md) and [quickstart](../marketplace-platform/quickstart.md) for the current increment.

## Summary

A producer buys three recordings in one Stellar transaction. A client opens a normal WAV on a disconnected computer, reproduces the mix and checks permissions and payments against an independent brief. The decisive demo uses two identical mixes and two genuine purchases. The client's campaign determines which file passes.

**First decision at build hour 48.** Prove the receipt and audio path on a second machine before investing in the studio UI. The critical path is Soroban checkout → authenticated native XLM transfers → verified order → signed WAV → independent review. Testnet covers the full build. A small public-network demonstration is conditional on the budget and the same verification gates.

## Technical Context

| Area | Choice and boundary |
|---|---|
| Language and build | Rust 1.93.0, Cargo workspace, strict TypeScript 7.0.2, Node 24.x and pnpm 10.22.0. Rust targets are `wasm32v1-none` for Soroban and `wasm32-unknown-unknown` for browser WASM. Keep the wasm-bindgen crate and CLI at 0.2.130. Confirm exact pins in the toolchain files and lockfiles. |
| Stellar | Protocol 30, Soroban SDK 30.0.0, Stellar CLI 30.0.1, `@stellar/stellar-sdk` 17.4.0 and `@creit.tech/stellar-wallets-kit` 2.8.0. Wallet adapters are explicitly selected in `packages/stellar/src/wallet.ts`; deployment profiles are in `packages/stellar/src/deployment.ts`. |
| Evidence | Externalize Core and exnode source revisions are pinned in [research](research.md). Settlement evidence uses the versioned invocation bundle and transaction set. SHA-256 and Ed25519 are verified in Rust and browser WASM. Build the pinned exnode source with Go 1.26.12 per the [toolchain guide](../../docs/build/toolchain.md). |
| Frontend | React 19.3.1, Vite 8.4.2, Tailwind 4, Zustand 5 and Dexie 4. Canvas and Web Audio support timeline rendering. Review exports use the current packages; check `pnpm-lock.yaml` before relying on older PDF dependency notes in this plan. |
| Storage and hosting | Guest work remains in browser IndexedDB. Hosted account sync, catalog, reviews, permissions and arrangements use the Node workspace service with PostgreSQL and private R2 storage. The service can read synced work and holds the review-decision seed; see the [workspace service guide](../../apps/workspace-service/README.md) and [trust boundaries](../../docs/operations/full-orbit-trust.md). |
| Tests | Cargo, Vitest and Playwright suites are invoked through `pnpm test` or focused `pnpm test:cargo`, `test:signing`, `test:replay`, `test:service` and `test:browser` commands. `pnpm demo -Check -Port 5307` checks the deterministic demo. The separate `pnpm test:testnet` path requires operator-controlled Testnet setup. |
| Project type and target | Hosted Marketplace and production Studio, local guest workspace, private client reviews, offline verifier and editor HTML, Rust CLI, Soroban checkout and arrangement contracts, workspace service and receipt collector. Chromium and Windows x64 are primary release targets; see the [current Marketplace rehearsal](../marketplace-platform/quickstart.md). |
| Performance goals | The original 15-second verifier targets below are historical planning targets. Current measured build and suite records are in [release testing](../../docs/release/testing.md); compare like-for-like inputs before using historical timing or memory figures. |
| Scale and limits | Current canonical audio supports up to 120 seconds at 48 kHz (`5,760,000` frames). Current upload limits and service behavior are documented in the [workspace service guide](../../apps/workspace-service/README.md) and [Marketplace API contract](../marketplace-platform/contracts/marketplace-api.md). The original v1 sizes and 15-day schedule below are superseded. |

Treat versions as build candidates until a clean build passes. Record exact resolved versions in `Cargo.lock` and `pnpm-lock.yaml`, pin external source revisions and verify tool checksums. Review advisories, upstream licenses, wallet behavior and actual transaction size before deploying. The installed Stellar CLI is 25.1.0 and wasm-bindgen CLI was absent at planning time. See the [quickstart](quickstart.md) for prerequisites.

## Consent, collection and delivery decisions

- Before checkout, collect independently authenticated [quotes](contracts/checkout.md#preliminary-quote-file), then a separate round of ordered consents. Apply the [fixed initial recipe rule](contracts/checkout.md#initial-arrangement-authorization) when any grant denies recuts. An editor cannot override that restriction by choosing an edition label.
- The studio requires a reachable collector at submission. Persist the signed attempt and obtain durable hash registration before sending. The collector watches the hash independently and never receives the signed envelope from the producer. Use the [recovery schema](contracts/receipts.md#private-recovery-file) after interruptions. Offline verification and editing remain service-free.
- Apply the [delivery matrix](contracts/media.md#delivery-rules) for all three outputs. Per-track signal labels use isolated Q16 contributions. Missing PDF glyphs use the [lossless Unicode fallback](contracts/review.md#distribution-and-pdf). Obtain a separately reviewed policy for each fresh judge roster.
- Keep one recording importer backed by the Rust reader, one Dexie source repository and one set of studio render bindings. The verifier calls the Rust review function, which reconstructs PCM internally. The offline editor takes explicit file inputs without importing IndexedDB.

## Test boundaries

| Suite | Inputs and allowed effects | Required evidence |
|---|---|---|
| Deterministic signing and host tests | Runtime-only disposable keys, fixed messages and clocks, isolated host and simulated transport. No public ledger claims. | Consent, locked-recipe rejection, local edition signing, failure on the third executed transfer and rollback. |
| Deterministic receipt replay | Attributed immutable purchased WAVs, complete real bundles, public signatures, separately obtained policies and pre-signed recuts. No private keys or network. | Native and browser parity, actual historical settlement, export from existing signed components, recut verification and all adverse controls. |
| Opt-in live acceptance | Fresh authorized testnet purchase, independent roster, separate editor key under operator control. Disconnect after collecting the proof. | One continuous new purchase, delivery and offline recut. Retain public results only. |

CI runs the first two suites from a clean checkout. A controlled transport can exercise failure states but cannot establish settlement. Never pair a newly generated order with a historical receipt for a positive result. No alternate trust switch or synthetic success path in shipped builds. Record the separate live run for release acceptance. For the pre-service feasibility probe only, launch a durable local capture watcher before sending and use the same hash-registration boundary.

## Constitution Check

[Constitution v1.1.0](../../.specify/memory/constitution.md). Pass means the design provides the required controls. Implementation and release still require evidence.

| Principle | Before research | After design |
|---|---|---|
| I. Correctness and explicit contracts | **Pass** — identify every untrusted input and version the boundaries. | **Pass** — four [contracts](contracts/) cover bytes, checkout, API, evidence and separate results. Reject ambiguous records and unsupported versions. |
| II. Tests as evidence | **Pass** — prioritize cross-boundary fixtures and failures. | **Pass** — test matrix below and [rehearsal](quickstart.md) cover every story. Planning edits have no executable behavior. Only document and workflow checks apply today. |
| III. Reproducibility | **Pass** — share the renderer and require independent trust. | **Pass** — integer PCM rules, dual native/WASM tests, pinned verifier and separate policy, trust set and brief. |
| IV. Simplicity | **Pass** — one studio, one contract, shared logic. | **Pass** — the server exists solely to persist and retry proof collection while tabs close. SQLite replaces a separate queue. No account system, hosted media store or custom consensus verifier. |
| V. Safe handling of value and evidence | **Pass** — atomicity, at-most-once settlement, privacy and cost cap required. | **Pass** — persistent markers, reconciliation, public commitments, permission gates, separate fee display, no automatic retries of payment and qualified report language. |

All work remains on `main`. No complexity exceptions. Do not publish secrets, private names, private terms or unauthorized recordings. Independently authored demo agreements and cleared recordings may be published with attribution.

## Project Structure

### Documentation

```text
specs/verify-music-licenses/
  spec.md                         user stories and acceptance criteria
  checklists/requirements.md      specification quality review
  plan.md                         implementation order and release gates
  research.md                     Phase 0 decisions and dependency revisions
  data-model.md                   records, invariants and transitions
  contracts/
    checkout.md                   signed bytes, consent exchange, Soroban ABI
    receipts.md                   collection API and settlement algorithm
    media.md                      PCM, recipe, RIFF and backup
    review.md                     policy, CLI, findings and report
  quickstart.md                   build and offline rehearsal
```

### Proposed source tree

```text
apps/
  studio/                         online studio and offline signing/recut entry
  verifier/                       read-only offline UI and local PDF export
  receipt-service/                Hono API, SQLite worker and exnode wrapper
contracts/checkout/               Soroban contract and host tests
crates/
  audio/                          pure renderer and PCM rules
  package/                        RIFF, manifest and signing bytes
  verification/                   grant, scope and settlement checks
  wasm/                           thin browser bindings
  cli/                            native verification and fixture driver
packages/
  stellar/                        wallet adapter, simulation and reconciliation
  ui/                             shared evidence and playback controls
fixtures/
  audio/  receipts/  masters/  tampered/  briefs/  trust/
tests/                            browser, recovery and cross-runtime tests
scripts/                          build, fixture checks and demo commands
```

Keep domain rules in Rust. Browser and CLI consume the same findings. Keep Soroban dependencies separate from the browser build. Use common signing vectors to test the small contract-side encoder against the native implementation. Generate typed bindings from the built contract. Keep all wallet and RPC dependencies out of the verifier. Build shared UI only for components used in both applications.

## Delivery sequence

### First 48 build hours • SC-001

| Hours | Evidence needed to progress |
|---|---|
| 0–8 | Build the pinned verifier. Authenticate the upstream Protocol 30 invocation, reject a changed event and withhold full settlement for the incomplete fixture. Confirm independent network profiles. |
| 8–24 | Generate three valid consent vectors, deploy on testnet and simulate fees. Settle three 2 XLM transfers, including a fresh account. Capture metadata immediately. Reject a known bad third payout during simulation. Separately force execution to fail at transfer three in the host test. Verify rollback of all credits and the marker. |
| 24–36 | Collect v2 evidence with `--txset` for two real orders. Match the exact envelope, ordered grants, three native transfers and return value. Reject swapped receipts and wrong policies on the second computer. |
| 36–48 | Create a short signed WAV via fixture tooling. Play it in two players. Disconnect the second machine, reproduce samples, change one sample and change the brief. Save results, sizes, timings, versions and hashes. |

**Stop condition.** If settlement cannot be independently established, freeze UI work and isolate archive, trust or event-format errors. Keep all safety checks. A classic transaction experiment may inform a revised design by day three. It cannot pass this plan's checkout gate without equivalent enforcement and a reviewed spec change. This historical contingency was superseded by the implemented product described in the [current README](../../README.md).

### Remaining build days

| Days | Deliverable and exit |
|---|---|
| 3–6 | Finish contributor signing, payer review, durable registration and recovery, the native/WASM verifier, comparison and PDF. Test concurrent submissions, archival restoration, stale RPC and service restarts on saved fixtures. |
| 7–10 | Finish real waveforms, keyboard-accessible controls, private and clean export, offline recut and independent delivery checks. Test from cold files with all network access disabled. |
| 11–12 | Run the offline handoff, adversarial tests and the budget review. Record two genuine campaign purchases on the selected network. Keep the live demo order separate. |
| 13–15 | Rebuild from a clean checkout. Verify fixture hashes, attribution, policy provenance, setup and demo recording. Publish IDs and transaction references with explicit network labels at submission. |

Protect the offline verifier, two-purchase comparison, recut and report. Cut optional animations, extra wallet adapters and hybrid signatures first. No public catalog, ongoing royalties, automatic rights adjudication or arbitrary audio effects.

## Release evidence

| Coverage | Automated evidence | Human or network evidence |
|---|---|---|
| US1 · FR-001–006, FR-016 · SC-001, SC-002, SC-005 | Cross-runtime findings, one-sample change, grant and receipt swaps, unknown keys, missing policy, wrong network, forged emitter, duplicate events and invalid files. Assert PDF retains failed and unknown findings. | Only the matching campaign passes. Reversing the brief reverses the choice. Both genuine settlements pass. |
| US2 · FR-007–012 · SC-003 | Signature mutations, wrong payer, expiry boundary, duplicate sources, destinations and orders, final-transfer rollback, lost replies, worker restart and archive recovery. | Confirm three exact payouts, fee separation, fresh-account creation, one settlement after retry and an unsent simulation rejection. Keep host rollback evidence separate. Check public payloads for private data. |
| US3 · FR-013, FR-015, FR-016 · SC-004, SC-005 | Signed sample vectors covering clipping, cancellation, negative half rounding, offsets, mute and trims. Property-test RIFF bounds, backup mismatch and clean-file privacy. | Two players and two disconnected reviewers agree on master and recut. Check handoff restrictions and source audibility. |
| US4 · FR-014, FR-015 · SC-004, SC-005 | Reject wrong editor, expired requested use and prohibited edits. Verify original and new edition signatures against one receipt. | Produce six-second recut offline without a wallet or new payment. |
| Client report and demo · SC-006, SC-007 | Time the offline fixture path and verify a clean build. | Check campaign IDs, decision, transaction and three payouts in each PDF. Rehearse 90 seconds including live checkout, dated prior purchases and PDF. |

**Spending.** The [idea budget](../../IDEA.md) models 40 XLM including three six-XLM rounds, reserve, deployment, fees and contingency. Before any public-network expense, record current acquisition cost, all fees, actual reserve and simulated deployment and checkout estimates. Keep a running USD total including failed attempts. Count team-controlled payouts in full. If the projected total reaches US$20, costs are uncertain or payment authorization is absent, stay on testnet. Never make public-network spending part of automated tests.

## Planning verification and handoff

The PowerShell setup script resolved the committed feature on `main`. Repository and dependency inspection confirmed the available tooling and upstream fixture shape. Spec Kit discovered all four expected artifact groups. Checks passed for 40 local links, all 16 functional requirements and seven success criteria, five PowerShell snippets (syntax only), unresolved markers and whitespace. This Spec Kit installation has no agent-context script. PowerShell updated only the managed block in `AGENTS.md` and preserved the main-only policy. Product tests, live transactions, budget quotes, browser runs and report checks require implementation. No product success criterion is claimed here.

The original v1 task list has been removed because its open items and obsolete flows no longer describe the repository. Use the completed [Marketplace task checklist](../marketplace-platform/tasks.md) for recorded implementation scope. Product acceptance, authorized publication, unauthenticated link checks and submission remain separate milestones.
