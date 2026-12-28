# Testing evidence

## Measured baseline (`dfefa8d` · 28 December 2026)

On 28 December 2026 [Verify StemProof](https://github.com/zaikaman/StemProof/actions/runs/52303747224) passed 49/49 jobs for [`dfefa8d`](https://github.com/zaikaman/StemProof/commit/dfefa8d7baf85695554263a28249e4ebfe66975a) and [Deploy](https://github.com/zaikaman/StemProof/actions/runs/52305225197) published it to Heroku and Vercel. These figures come from the hosted quality report for `dfefa8d` (alongside the earlier `21303ac` and `d21b65a` CI baselines and the Dec 28 live read-only check).

| Check | `dfefa8d` (Dec 28) | `21303ac` (Dec 28) | `d21b65a` (Dec 27) |
| --- | --- | --- | --- |
| Rust, Vitest and Chromium | 212, 874, 93 (0 skipped/flaky) | 208, 873, 93 (0 skipped/flaky) | 204, 873, 93 (0 skipped/flaky) |
| Contract invariants and adversarial parity | 12/12 and 59/59 | 12/12 and 59/59 | 12/12 and 59/59 |
| Lint and type checks | 704 files, 0 warnings/errors | 703 files, 0 warnings/errors | 676 files, 0 warnings/errors |
| Native Rust line coverage and WASM exports | 97.95% and 53/53 | 97.88% and 53/53 | 97.80% and 53/53 |
| Merged TypeScript coverage | Lines 93.82%, stmts 92.75%, branches 85.70%, funcs 95.25% | Lines 93.82%, stmts 92.74%, branches 85.68%, funcs 95.23% | Lines 93.71%, stmts 92.65%, branches 85.70%, funcs 95.21% |
| Rust mutation checks | Contracts 319/319; selected 523/523 (100.00%), `settlement.rs` 50/50 | Contracts 315/324; selected 93.54%, `settlement.rs` 42/50 | Contracts 315/324; selected 94.20%, `settlement.rs` 53/61 |
| TypeScript mutation checks | 1,079/1,079 (100.00%) | 1,073/1,079 (5 survived, 1 uncovered) | 1,073/1,079 (5 survived, 1 uncovered) |

**Live read-only check (28 December 2026).** `pnpm verify:testnet` passed 17/17 against live Soroban RPC (unified v4 WASM hash), Horizon (all 13 recorded Testnet transactions and payouts), Heroku `/ready` (HTTP 200), Vercel `/api/v2/capabilities` (HTTP 200) and Vercel `/api/v3/capabilities` (HTTP 200).

**Mutation checks in `dfefa8d` CI (28 December 2026).** Targeted tests killed all 41 distinguishable survivors across all three gates (4 contract, 31 selected Rust, 6 TypeScript), with 8 proven uncompiled/unreachable/equivalent Rust mutants excluded explicitly in `.cargo/mutants.toml` (0 TypeScript ignores). Commit `dfefa8d` ([Verify run `52303747224`](https://github.com/zaikaman/StemProof/actions/runs/52303747224)) confirmed all three mutation gates at 100.00% on GitHub Actions, including the two mutants that had hit transient Windows `LNK1104` during the earlier local run (`zk.rs:109:21` and `identity.rs:21:5`).

| Gate | CI `645aef0` baseline | CI `dfefa8d` result | Excluded (`.cargo/mutants.toml`) | Unviable (`645aef0` / `dfefa8d`) |
| --- | --- | --- | ---: | --- |
| Soroban contracts (`stemproof-checkout`, `stemproof-arrangement-checkout`) | 315/324 (9 missed, 0 timeout) | **319/319 caught (100.00%)** (`checkout` 67/67, `arrangement` 252/252; 0 missed, 0 timeout) | 5 | 52 / 52 |
| Selected Rust modules (14 files, 18 shards) | 492/526 (93.54%, 34 missed, 0 timeout) | **523/523 caught (100.00%)** (0 missed, 0 timeout) | 3 | 43 / 43 |
| TypeScript (7 files, `stryker.config.mjs`) | 1,073/1,079 (99.44%, 5 survived, 1 no coverage) | **1,079/1,079 detected (100.00%)** (1,079 killed, 0 timeout, 0 survived, 0 no coverage, 0 ignored) | 0 | 0 / 0 |

Per-module CI `dfefa8d` selected Rust results (8 previously failing modules; `scope.rs` 29/29, `campaign.rs` 27/27, `permissions.rs` 44/44, `agreements.rs` 4/4, `reproduce.rs` 8/8 and `recipe.rs` 50/50 remained 100.00%):

| Module | CI `645aef0` | CI `dfefa8d` | Excluded |
| --- | --- | --- | ---: |
| `crates/verification/src/settlement.rs` | 42/50 | **50/50** (4 unviable) | 0 |
| `crates/verification/src/transfers.rs` | 24/25 | **25/25** (0 unviable) | 0 |
| `crates/verification/src/policy.rs` | 142/152 | **152/152** (6 unviable) | 0 |
| `crates/verification/src/identity.rs` | 21/22 | **22/22** (3 unviable) | 0 |
| `crates/package/src/evidence.rs` | 18/20 | **18/18** (4 unviable) | 2 |
| `crates/package/src/signatures.rs` | 11/19 | **19/19** (3 unviable) | 0 |
| `crates/package/src/digest.rs` | 1/4 | **4/4** (11 unviable) | 0 |
| `crates/audio/src/render.rs` | 71/72 | **71/71** (2 unviable) | 1 |

Per-file CI `dfefa8d` TypeScript results (7 shards): `brief.ts` 210/210, `compatibility.ts` 329/329, `editions.ts` 236/236, `payouts.ts` 91/91 (was 88/91), `money.ts` 82/82 (was 79/82), `cut.ts` 45/45, `open.ts` 86/86.

Disclosed `.cargo/mutants.toml` exclusions (8 total; verified via `-ListOnly` diff against CI with 0 unintended removals):

| Location | Mutation | Proof |
| --- | --- | --- |
| `contracts/arrangement/src/lib.rs:68:9` | `Checkout::__constructor` -> `Ok(())` | Inside `#[cfg(not(any(test, feature = "v4")))]`; uncompiled when `stemproof-arrangement-checkout` runs with `--features v4` and `cfg(test)`. |
| `contracts/arrangement/src/hash.rs:15:5` | `payer_bytes` -> `Ok(Default::default())` | Inside `#[cfg(not(any(test, feature = "v4")))]`; uncompiled when `stemproof-arrangement-checkout` runs with `--features v4` and `cfg(test)`. |
| `contracts/arrangement/src/validate.rs:55:24` | `\|\|` -> `&&` in `items` | `!self_owned` enforces `min_price >= 1` and `price >= min_price >= 1`, and checked addition rejects overflow before the guard, so `paid_count == 0 <=> total == 0`. |
| `contracts/checkout/src/validate.rs:44:24` | `\|\|` -> `&&` in `items` | Same invariant: `paid_count == 0 <=> total == 0` under `min_price >= 1`, `price >= min_price`, and checked addition. |
| `contracts/arrangement/src/zk.rs:78:21` | delete `-` in `validate_vk` | Return value of `bn.pairing_check(...)` is discarded (`let _ = ...`); host validates canonical Fq2, on-curve and G2 subgroup membership identically, and BN254 G1 has cofactor 1. |
| `crates/package/src/evidence.rs:49:16` | `>` -> `==`, `>` -> `>=` (2 mutants) | Unreachable defense-in-depth: `26 + RECORD (131,072) + 3 * MONO (11,520,000) + PROOF (20,971,520) = 55,662,618 < EVIDENCE (62,914,560)`. |
| `crates/audio/src/render.rs:140:20` | `>` -> `>=` in `verify_mix` | When `min_len == tail_start`, `expected_pcm[tail_start..min_len]` is empty (0 iterations), `frame_sample` is pure and safe (`Recipe::validate` enforces `end <= r.frames`), and execution returns the identical `MixMismatch::Sample`. |

All 7 previously documented `settlement.rs` survivors (`141:9`, `215:18` x2, `216:9`, `229:9`, `230:9`, `243:9`) and `153:33` are now killed by deterministic tests (`crates/verification/tests/delegation.rs` and synthetic test-quorum bundles in `crates/verification/tests/internal/zk_statement.rs`), so `settlement.rs` reaches 50/50 with 0 exclusions. No production contract code or `fixtures/trust/*.json` changed; no Testnet redeploy is required.

## Phase 12 results

On 27 December 2026 [Verify](https://github.com/zaikaman/StemProof/actions/runs/52119791953) passed 49 jobs for [`d21b65a`](https://github.com/zaikaman/StemProof/commit/d21b65a41b83940e58c58c166c858a09bd6cf592). Download the run's `stemproof-quality-<commit>` artifact and compare the revision in `report.json` with the [release audit](checklist.md).

All configured thresholds passed. Surviving mutations remain a limitation. The historical survivor analysis below applies to its own revision.

## Earlier baselines

The [verified baseline at `32f69ce`](https://github.com/zaikaman/StemProof/actions/runs/51518610465/attempts/1) passed 12/12 settlement invariants and 59/59 CLI, WASM and SDK comparisons. Rust contract mutation tests caught 155 of 157 viable mutations (98.73%), the verifier modules selected at that baseline caught 98.74% and all 1,034 TypeScript critical-module mutations were detected. [Survivor analysis](#survivor-review)

22 December 2026. Measured from the main working tree on Windows x64 with Node 24.11.1, pnpm 10.22.0 and Rust 1.93.0. CI jobs run the same suites on Windows and Linux through [Verify StemProof](../../.github/workflows/verify.yml).

> The figures below are a dated quality report, not the latest run totals. Check the [engineering evidence section](../../README.md#engineering-evidence) and [successful main workflow runs](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml?query=branch%3Amain+is%3Asuccess) for the commit currently being reviewed.

## Commands

| Check | Command |
|---|---|
| Deterministic unit, integration and replay tests | `pnpm test` |
| Cargo contract and crate tests | `pnpm test:cargo` |
| Signing and recovery tests | `pnpm test:signing` |
| Receipt service tests | `pnpm test:service` |
| Offline replay and parity tests | `pnpm test:replay` |
| Browser journeys with external requests blocked | `pnpm test:browser` |
| Unit coverage with enforced thresholds | `pnpm coverage` |
| Native Rust coverage | `pnpm coverage:rust` |
| WASM export coverage | `pnpm coverage:wasm` |
| Rust mutation testing (`cargo-mutants`, offline) | `pnpm mutation:rust` |
| TypeScript critical-module mutation testing (Stryker) | `pnpm mutation:ts` |
| Offline demo check | `pnpm demo -Check -Port 5307` |
| Authorized Stellar Testnet rehearsal | `pnpm test:testnet` |

CI also runs `cargo fmt`, locked offline `cargo clippy -D warnings`, `pnpm typecheck`, production builds, the offline demo browser check, workspace service tests and the collector smoke test. The live Testnet suite stays separate from ordinary CI.

## Coverage on 22 December 2026

The merged report combines `pnpm exec vitest run --coverage` (172 test files, 623 tests) with V8 coverage from the offline Playwright journeys (107 browser scripts). All tests passed. `node scripts/coverage-merge.mjs` projects browser hits onto the unit report and writes `coverage/coverage-summary.json` and `coverage/coverage-merged.json`.

| Metric | Merged | Enforced floor in `scripts/coverage-merge.mjs` | Unit-only floor in `vitest.config.ts` |
|---|---:|---:|---:|
| Statements | 94.08% | 90 | 78 |
| Branches | 87.76% | 85 | 69 |
| Functions | 96.25% | 95 | 78 |
| Lines | 95.19% | 90 | 80 |

The `coverage-report` CI job downloads the three `vitest` unit coverage shards and six `playwright` shard artifacts, then runs `scripts/coverage-merge.mjs` and fails when a merged threshold is missed. Browser coverage runs only when `STEMPROOF_BROWSER_COVERAGE=1` is set. Web workers are covered by unit tests because Playwright page coverage does not include worker scripts. The merger checks the combined unit results separately so browser coverage cannot hide a unit regression.

Strict per-file thresholds cover the critical logic that already reaches the target:

| File | Lines | Branches | Functions |
|---|---:|---:|---:|
| `apps/studio/src/orders/money.ts` | 100 | 100 | 100 |
| `apps/studio/src/dashboard/payouts.ts` | 100 | 100 | 100 |
| `apps/studio/src/recut/cut.ts` | 100 | 100 | 100 |
| `apps/studio/src/catalog/compatibility.ts` | 98.41 | 88.51 | 100 |
| `apps/studio/src/catalog/editions.ts` | 95.31 | 98.79 | 94.11 |
| `apps/studio/src/catalog/brief.ts` | 91.07 | 92.95 | 100 |
| `apps/studio/src/recut/open.ts` | 100 | 96.15 | 100 |

`pnpm coverage` still runs Vitest only, so use `node scripts/coverage-merge.mjs` after a browser coverage run to check the merged thresholds.

## Native Rust and WASM coverage

`pnpm coverage:rust` runs all workspace tests using the pinned `llvm-tools` component and `cargo-llvm-cov` v0.9.4. Native JSON, LCOV and console reports exclude `crates/wasm/src`. The shared audio, verification and packaging crates remain in scope. `pnpm quality` checks the floors and writes `dist/quality/coverage/rust-coverage-summary.json`.

| Metric | Measured | Enforced floor in `scripts/quality.mjs` |
|---|---:|---:|
| Lines | 99.15% (4,792 / 4,833) | 90 |
| Regions | 97.27% (8,661 / 8,904) | 88 |
| Functions | 98.94% (467 / 472) | 85 |

Per-module line coverage and enforced floors:

| Module | Lines | Measured | Floor |
|---|---:|---:|---:|
| Checkout contract core | 183 / 183 | 100.00% | 100 |
| Arrangement contract core | 306 / 306 | 100.00% | 100 |
| Audio engine | 463 / 468 | 98.93% | 98 |
| Verification engine | 1,584 / 1,602 | 98.88% | 98 |
| Evidence packaging | 738 / 745 | 99.06% | 95 |
| CLI | 394 / 401 | 98.25% | 90 |

Contract metrics exclude standalone test source files and the declaration-only shared `contracts/checkout/src/types.rs`. That file has three synthetic `TryFrom` lines generated by `#[contracttype]` (marked `inline(always)` by the SDK macro), which `cargo-llvm-cov` reports as unexecuted even when the conversions run; with them included, checkout raw line coverage is 98.39% (183 / 186). Native Rust tests now exercise the previously zero-coverage `crates/verification/src/approval.rs`, `delivery.rs` and `multitrack.rs` modules, package writers and CLI command paths.

`pnpm coverage:wasm` builds the release bindings and runs the offline Vitest suite. It records calls into `generated/stemproof_bg.wasm`, including bound class methods and calls returning errors. The denominator includes every exported function except internal names starting with `__`. The [WASM export tests](../../tests/parity/wasm-exports.test.ts) check signed PCM peaks, lossless mono export and evidence removal. They also replay a historical multitrack receipt, authenticate the signed edition and reject altered sources, missing proof, a mismatched campaign and modified master audio.

Inspect `dist/quality/coverage/wasm-coverage-summary.json` for the binary SHA-256 and the called and uncalled names. Both the standalone command and CI require **100% export coverage**. CI combines the signing, service and replay shards before checking the full export list from the compiled binary. A newly exported function must be exercised to pass. Missing evidence, empty measurements and mismatched binaries also fail the check.

## Mutation checks

The `quality-report` job checks three independent scores before rounding. The two Soroban contracts require 95%, the selected Rust modules 80% and the seven TypeScript modules 90%. Each selected Rust module must catch at least one mutation. These are acceptance thresholds. The historical measurements below predate the expanded module set.

The [merger](../../scripts/mutation-merge.mjs) requires two checkout shards, four arrangement shards, two shards each for `permissions` and `policy`, and one shard per remaining selected module. The selected shards cover verification `scope`, `campaign`, `permissions`, `settlement`, `transfers`, `policy`, `agreements`, `identity` and `reproduce`; package `evidence`, `signatures` and `digest`; and audio `render` and `recipe`. Each module job targets one exact source file in the verification, package or audio crate and checks that every reported mutant belongs to that file. Each Rust job must pass its baseline and account for every entry in Cargo's generated inventory exactly once. Review surviving changes in `mutation/rust/selected/summary.json` and the [negative tests for incomplete reports](../../scripts/mutation-merge.test.mjs).

The arrangement mutation run enables `private-offers`. It skips the compiled tests because they execute a fixed binary. The Windows job separately runs those tests against both optimized variants, including exact payer and transfer authorization. See the [local commands](../../CONTRIBUTING.md#checks-from-the-root).

## Mutation testing on 23 December 2026

Rust counts caught mutants out of caught, missed and timed out mutants. TypeScript counts kills and timeouts as detected, and survivors and uncovered mutants as undetected. Individual shards collect results without enforcing a minimum.

- **Rust (`cargo-mutants` v27.1.0, offline)**: Configured in `.cargo/mutants.toml` (`additional_cargo_args = ["--offline", "--locked"]`) and run via `pnpm mutation:rust` (`scripts/mutation-rust.ps1`). The workspace lists 1,773 mutants (`stemproof-checkout`: 76, `stemproof-arrangement-checkout`: 99, `stemproof-audio`: 393, `stemproof-package`: 398, `stemproof-verification`: 520, `stemproof-cli`: 97, `stemproof-wasm`: 190). CI runs both Soroban contracts, selected verification, package and audio modules, and uploads `dist/quality/mutation/rust/summary.json` and `dist/quality/mutation/rust/selected/summary.json`.
  - Soroban contracts combined at `6e640e2` scored **98.73%** across 175 mutants (155/157 viable caught, 2 missed, 0 timeout, 18 unviable).
  - Validation files: `contracts/arrangement/src/validate.rs` **98.41%** (62/63 viable caught, 1 unviable) and `contracts/checkout/src/validate.rs` **98.08%** (51/52 viable caught).
- **TypeScript (Stryker 10.2.0 + `@stryker-mutator/vitest-runner`)**: Configured in `stryker.config.mjs` and run via `pnpm mutation:ts` against the seven modules with strict coverage floors in `vitest.config.ts`. Uploads `dist/quality/mutation/ts-mutation.json`.
  - The seven modules scored **97.85%** (1,115 mutants, 1,089 killed, 2 timeouts, 24 survived, 0 uncovered). This combines the local 407-mutant `compatibility.ts` report with a 708-mutant run of the other six modules. A focused rerun after splitting out the first-stem test caught all 11 mutations in the warning and ranking paths. Those 11 are already in the total.
  - Per file: `cut.ts` 100.00%, `money.ts` 100.00%, `brief.ts` 100.00%, `editions.ts` 100.00%, `payouts.ts` 100.00%, `open.ts` 100.00%, `compatibility.ts` 94.10% (381 killed, 2 timeout, 24 survived).

### Survivor review

The table below describes the December 23 source. The current compatibility scorer reads canonical Camelot codes directly, applies the same tempo rules to anchors and candidates, clamps interpolation at its endpoints and iterates over actual permissions and slots. [Regression cases](../../tests/signing/compatibility.test.ts) cover missing metadata, the 2% and 25% boundaries, key wraparound and exact ranking above the JavaScript safe integer limit. Use the mutation summary attached to the tested commit for current counts.

The deployed Rust guards remain intact. Simplifying the guard changed the optimized private contract hash in a local build. [Generated settlement tests](../../contracts/checkout/src/test_generated.rs) independently check zero external transfers at every supported order size, one paid recording in each position and the maximum payable total. Equivalent mutations still count as missed.

Both [checkout](../../contracts/checkout/src/validate.rs#L44) and [arrangement](../../contracts/arrangement/src/validate.rs#L50) replace the final OR with AND in `items`. Self-owned rows add nothing to either counter. Each external row must satisfy `price >= min_price > 0` before it increments `paid_count` and adds to `total`. Checked addition rejects overflow before the guard. The two zero tests therefore always agree.

In [render verification](../../crates/audio/src/render.rs#L140), replacing `min_len > tail_start` with `>=` is equivalent. When the two values are equal, the tail iteration is empty and execution returns the same mismatch position. In [evidence encoding](../../crates/package/src/evidence.rs#L42), replacing `len > LIMIT` with `>=` or `==` is equivalent because the per-field limits sum to less than the total evidence limit, so that branch cannot be reached.

All 24 TypeScript survivors are in [compatibility.ts](../../apps/studio/src/catalog/compatibility.ts). Match the location and replacement in the Stryker report when reviewing a new run. Recheck these explanations if the input rules or scoring formula change.

| Lines | Count | Why the result stays the same |
| --- | ---: | --- |
| 50–52 | 4 | [Key lookup](../../apps/studio/src/catalog/musicalKeys.ts) returns a complete Camelot code (1–12 followed by A or B) or null. Dropping either regex anchor still matches the entire code. Skipping the null check makes the regex reject the string `"null"`. Skipping the match check is safe with the original null check in place. |
| 70, 162 | 3 | Each BPM truthiness check already excludes zero, including negative zero. Changing whether the subsequent comparison includes zero cannot affect either input or the anchor filter. |
| 79 | 1 | The first finite delta overwrites the initial match kind. If none is finite, the score is zero and the note is always `Tempo gap`. |
| 82 | 1 | Taking the last tied delta preserves the score. Direct and half/double tempos differ by a factor of two, so their equal relative error is about 29.3% at the geometric midpoint. That already yields `Tempo gap`. Both ratio choices share a label. |
| 89, 91 | 2 | At exactly 2% and 25%, interpolation rounds to 100 and 0 respectively, matching the endpoint branches. The note uses a separate comparison. |
| 117 | 2 | Distance is null exactly when either normalized key is absent. Dropping the distance check leaves both key checks. Requiring null distance together with a missing first key still catches that key, and the second key has its own check. |
| 148 | 1 | The extra iteration tests bit 7. Masking with 127 already cleared it, so no extra label is appended. |
| 165, 169 | 8 | Four guard changes per expression can admit an unset or nonpositive candidate BPM. Every anchor then returns 70 and `Tempo unset` from `scoreTempo`. Averaging those scores and selecting the worst note reproduce the defaults. The empty-anchor guard remains in place. |
| 272 | 1 | The sign comparison only runs after excluding a zero price difference. Equal prices still use the ID tie-breaker. |
| 293 | 1 | At index `selected.length` there is no stem. The missing-stem guard skips the extra iteration before it can add a replacement group. |

The two timeouts reverse the loop increments on lines 148 and 293. They count as detected because the loops no longer terminate.

The [first-stem ranking test](../../tests/signing/compatibility.test.ts) covers a behavior change from the earlier report. An empty selection still requires checking the candidate's price. The maximum unsigned 64-bit amount passes and one stroop more produces a checkout warning. Run `pnpm exec vitest run tests/signing/compatibility.test.ts` to verify both outcomes.

## Requirements to tests

| Requirement | Primary automated evidence |
|---|---|
| Atomic checkout, third-payout rollback, self-owned slots, duplicate settlement, expired grants | `contracts/checkout/src/test*.rs`, `crates/arrangement/src/test*.rs`, `tests/signing/self-owned-checkout.test.ts` |
| Offline verification, tampered evidence, wrong campaign, cross-runtime parity | `tests/parity/*.test.ts`, `crates/verification/tests/*.rs`, `tests/e2e/verifier-errors.spec.ts` |
| Signing, key protection and recovery | `apps/studio/src/keys/keyfile.test.ts`, `tests/signing/*.test.ts` |
| Receipt capture, worker restart and settlement recovery | `apps/receipt-service/test/*.test.ts`, `tests/service/*.test.ts` |
| Deterministic mixing, trimming, non-destructive replacement | `crates/audio/tests`, `apps/studio/src/audio/*.test.ts`, `apps/studio/src/orders/project.test.ts`, `tests/parity/long-audio.test.ts` |
| Permitted re-cuts and prohibited edit rejection | `apps/studio/src/recut/*.test.ts`, `tests/e2e/recut.spec.ts`, `tests/e2e/recut-denied.spec.ts`, `tests/e2e/editions.spec.ts` |
| Marketplace, licensing, favorites, workspace persistence | `tests/service/*.test.ts`, `apps/studio/src/marketplace/*.test.ts`, `apps/studio/src/workspace/*.test.ts`, `apps/studio/src/timeline/projects.test.ts` |
| Offline product journeys, accessibility and recovery | `tests/e2e/*.spec.ts` |
| Contract and live Testnet evidence | [Controlled purchases](transactions.md), [network decision](network.md), [deployments](deployments.md) |

Offline verification examples and recorded mutation checks are in [adversarial.md](../acceptance/adversarial.md) and [clean-build.md](../acceptance/clean-build.md). Performance measurements are in [performance.md](../acceptance/performance.md).

## Known gaps and trust assumptions

- WASM export coverage measures entry points exercised by Vitest. It cannot establish Rust line or branch coverage inside WASM and excludes Playwright-only calls.
- CI mutation testing covers two Soroban contracts, fourteen selected Rust modules and seven TypeScript modules. Remaining Rust crates run on demand via `pnpm mutation:rust`. The [survivor review](#survivor-review) records the assumptions behind each equivalence.
- Merged coverage meets the 90% line, 85% branch, 95% function and 90% statement targets. It relies on browser coverage from the Playwright suite, so `pnpm coverage` alone does not meet the merged targets.
- The `coverage-report` job enforces the unit and merged thresholds. The final `quality-report` requires that job to pass.
- Testnet transaction hashes and contract IDs in [transactions.md](transactions.md) are historical evidence from controlled demo accounts. They are not live activity.
- Verification trusts independently provisioned policy roots and validator membership. See [full-orbit-trust.md](../operations/full-orbit-trust.md).
