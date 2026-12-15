# Phase 1 build log

Baseline 4ecd82c3fe98ba840dc774c87fdb7e850238e348 on main, clean before changes. Windows x64 MSI MS-7D90. Planning and prerequisite inspection excluded. UTC clock starts with setup.

- Hour 0 at 2026-12-14 17:13:15Z
- Hour 8 at 2026-12-14 17:46:08Z
- Hour 24 at 2026-12-14 18:02:38Z
- Hour 36 at 2026-12-14 18:07:42Z
- Hour 48 at 2026-12-14 19:18:00Z


T001 and T002 passed. git status -sb and .specify/scripts/powershell/check-prerequisites.ps1 -Json -RequireTasks -IncludeTasks confirmed main and specs/verify-music-licenses with all five document groups. Requirements 16/16.

## Setup checks on the baseline plus working changes

- T003 git check-ignore matched wallets, keys, environment, recovery, volumes, RPC dumps and target. It left fixtures/audio/a.wav and this log visible.
- T004 rustup show confirmed both WASM targets. rustc target/probe.rs -o target/probe.exe linked a minimal print program and target/probe.exe printed linked.
- T005 pnpm config get engine-strict returned true. Node and pnpm matched.
- T006 neutral script and slot plan reviewed against quickstart. No bookings or outreach. Machine B and participants remain unconfirmed.
- T007–008 scripts/check-tools.ps1 rejected system Stellar 25.1.0 and absent binaries. It passed after local installation and the patched Go rebuild. See [toolchain](toolchain.md).
- T009 cargo build --workspace initially found the missing native panic handler. Scoping no_std to WASM fixed the build.
- T010–012 checked strict settings and [dependency review](dependencies.md). pwsh -File tests/setup/testnet.ps1 failed before implementation then accepted only the expected mocked RPC and rejected wrong profile, protocol, passphrase, error and timeout. The profile name dates the local selection. RPC getNetwork cannot authenticate a reset epoch on its own. Require independent snapshot review in T017 before use.
- T013 cargo build --locked -p stemproof-cli and cargo build --locked -p stemproof-wasm --target wasm32-unknown-unknown passed. Direct contract Cargo build was rejected by SDK. stellar contract build --locked --manifest-path contracts/checkout/Cargo.toml passed (empty contract as planned).
- T014 pnpm install and pnpm install --offline --frozen-lockfile succeeded. pnpm typecheck and pnpm build passed. A temporary Node probe started each Vite server on loopback, fetched its titled HTML and transformed entry, then started the Hono entry on an ephemeral port and received the expected 404. Wallet dependency warnings and six audit findings remain in the dependency review.
- T015 tests/setup/runner.ps1 failed before the runner existed and passed after implementation. Both signing and replay refused secret, RPC and skip-verify sentinels. An unconfigured testnet request returned exit 2 without network access. A temporary replay test catching a forbidden fetch failed the suite with exit 1 as expected. Removed that negative probe. pnpm test passed the mocked RPC controls, environment checks, one Cargo test (RFC 8032 public replay and mutation), three Vitest tests and two Chromium file tests. cargo fmt --all -- --check and cargo clippy --workspace --all-targets --locked -- -D warnings passed. git diff --check passed.

Phase 1 covers setup only. No real settlement evidence, live network validation, device trials or product acceptance. The app and contract entries remain empty. Native network source checks catch common mistakes. Hard isolation requires a disconnected host.

## Phase 2 · 2026-12-15 · main 5498061 plus working changes

See [upstream authentication](hour-08.md), [checkout and rollback](hour-24.md), [certified receipts](hour-36.md) and [portable proof](hour-48.md). T056 and T072 deferred by the operator. The second PC and reviewer remain unavailable. No UI expansion. No mainnet funds used.

cargo fmt --all -- --check, cargo clippy --workspace --all-targets --locked --offline -- -D warnings, locked browser WASM build, scripts/build-contract.ps1, pnpm typecheck and pnpm test passed. The final suite ran 30 Rust tests, 3 Vitest tests, 2 Playwright setup checks and the existing setup guards. The four fixture TS scripts are included in root typechecking. The independent PC acceptance gate remains open. No release or publication.

## Phase 3 · 2026-12-15 · main cdf0ae0 plus working changes

The operator authorized continued implementation with the independent gates open. T056, T072 and T117 still need a disconnected second machine. [Local outcomes and independent review procedure](../acceptance/us1.md). No new payment, deployment or publication.

- T073–082. Added the review, identity, scope, permissions, backup, CLI, parity, browser and report tests. Initially the new Rust interfaces and bindings were absent. Legacy CLI output failed the new assertions. Browser integration exposed a picker remount that dropped rapid file selections. Stable component identity fixed it.
- T083–093. Ran cargo test --workspace --locked --offline through pnpm test. Matched the decision matrix, including contradictory findings alongside missing inputs. Both helper round trips passed. The CLI preserved certified transfer rows under both briefs and omitted private text. A new renderer version initially failed as malformed and now leaves review incomplete.
- T094–096. scripts/build-bindings.ps1 checked wasm-bindgen 0.2.130, built the release Windows CLI and generated the WASM, JavaScript and types from the same locked source. Fourteen complete report comparisons matched, plus one binding test.
- T097–108. Inspected desktop and mobile layouts. The offline browser tests checked stale input rejection, reset, file errors, key inspection, sidecar restoration, reversed decisions and playback continuity across stem selection and the sleeve flip. The supplied session artwork is illustrative. It does not identify a signer.
- T109–116. pnpm build produced dist/verifier.html, dist/stemproof.exe and dist/SHA256SUMS. The standalone page ran from a separate file URL with the build tree blocked, network attempts intercepted and service workers disabled. Five PDF scenarios passed, including altered multilingual text and exact CRLF downloads. The offline verifier embeds the local IBM Plex fonts and SIL licenses. pdfjs-dist is a test-only dependency.
- Final checks passed. cargo fmt --all -- --check, cargo clippy --workspace --all-targets --offline --locked -- -D warnings, pnpm typecheck, pnpm test (58 Rust, 19 Vitest and 11 Playwright). Also checked the four master/brief combinations with the release CLI. All had three transfers. Only the two crossed cases failed, both for campaign scope alone.

SHA-256 for the tested local build follows. Authenticate the distribution record separately before relying on these files.

~~~text
57d104d8ac9cedeb19e2b38c13817b56529386da6ee20dc498a1f3d4e37aa015  verifier.html
333ae9aab2ec4c74d9c2a25b3e9d14fd6c73085a4eae6a4363b5815afc69ce8b  stemproof.exe
~~~

## Laptop evidence · 2026-12-15 Bangkok time

T056 and T117 completed. Verified 23 hashes, 15 native outcomes, all four JSON comparisons and four PDF reports. The operator confirmed disconnection despite the adapter availability flag. T072 still needs a second player and reviewer decision. See [the evidence and limitations](../acceptance/us1.md).

## T072 · Cross-device playback · 2026-12-15 Bangkok time

Go. Both files reached EOF in separate VLC 3.0.24 processes on this PC. Both raw decodes matched the original PCM exactly. Combined with the laptop Media Player check and disconnected proof run, this closes [T072](hour-48.md) under the operator-approved cross-device arrangement.

## Phase 4 · Licensing and recovery · 2026-12-15 Bangkok time

Working tree on main based on `0aa4697`. T118–T192 passed local checks. The subsequent authorized [live pilot](../acceptance/us2.md) completed T193.

| Tasks | Check and expected result | Observed |
|---|---|---|
| T118–T120, T131 | `cargo test --offline --locked -p stemproof-checkout`, `pwsh -NoProfile -File scripts/build-contract.ps1`. Reject invalid authorization, exact expiry, replay and omitted restore access. Keep the deployed ABI and bytes. | Seven tests passed. Changing the expiry comparison made the boundary test fail. The enforcing footprint rejected access to the omitted archived key. The restored marker blocked a second checkout. WASM SHA-256 `e6127ff386324180ddfb259d72d3d463dae7ab82e4761b058e3a235c341e58a1` matched enrollment. |
| T121–T122, T132–T147 | Signing suite, studio entry and project Playwright specs. Reject wrong keys, modified grants and invalid source replacements. | Both encrypted key roles reopened in Chromium. Signed quote and consent mutations were rejected. Three WAVs produced a private request that survived reload. A revision changed the ID. The failed-order revision test retains the old journal and discards approvals. |
| T123–T125, T148–T167 | Stellar and journal tests, recovery replay and checkout review. Require unchanged XDR, one claim, explicit approval, durable registration and conservative reconciliation. | Controlled wallet refusal, stale callbacks, lost replies, quota failure, conflicting imports and restarts passed. Historical captures matched the original transaction fields. Imported fee and creation claims stay unconfirmed until checked against RPC. |
| T126–T128, T168–T181 | Service API, SQLite worker and archive tests. Reject invalid requests, released leases, stale workers and unrelated evidence. | Pending registration survived restart. The 24-hour, 48-hour and 14-day clocks behaved separately. Archive reconstruction reproduced A and rejected substituted evidence. The portable tool refused to overwrite an existing output. |
| T182–T183, T191 | `docker compose -p stemproofphase4 up --build --wait receipts`, loopback readiness, container restart with historical adapters and Playwright service restart. | Healthy on port 8787 as UID 1000. The Linux binary matched the independent digest in the Dockerfile. Missing and read-only data mounts failed. During interrupted assembly the bundle returned 409. Reopening the same SQLite volume returned 200 with the original proof for ledger 6249523. Test containers and volume removed. |
| T129–T130, T184–T190 | Playwright licensing, privacy and studio recovery tests. Keep private fields local, allow one simulated send, verify historical evidence independently. | Browser closure before and after send preserved one attempt and registration. No automatic replacement or private canary leak. A fresh order rejected the old proof. A restored historical journal rejected B, verified A, downloaded identical proof bytes, then withheld readiness under changed policy coverage. |
| T192 | `pwsh -NoProfile -File tests/setup/runner.ps1`, pilot replay and unconfigured `pnpm test:testnet`. | Seven invalid configurations rejected before network access. Three pilot tests passed. Missing operator approval returned exit 2. |

The frozen offline install, `pnpm typecheck`, `cargo fmt --all -- --check`, `cargo clippy --offline --locked --workspace --all-targets -- -D warnings` and `pnpm test` passed. The final run included 64 Cargo tests, 120 Vitest tests and 17 Playwright tests. Node 24.11.1 warns that SQLite is experimental. Vite reports large chunks including the embedded WASM. The tests use disposable signing keys and isolated transport or genuine saved receipts.

T193 passed separately on 2026-12-15 with one authorized software signature and one submission. Ledger 6255763 closed on testnet and `exnode` collected the 158,151-byte certified proof bundle. Both runs of `pnpm test:testnet` exited 0. The three fresh destinations each received 2 test XLM and the payer incurred 106,686 stroops in fees. The Varial extension and independent human onboarding remain untested.

## Phase 5 · Master delivery · 15 December 2026

Working tree on main based on `bd26b66`. T194–T232. See [the US3 record](../acceptance/us3.md) for the operator run, files, player checks and limitations.

| Tasks | Expected | Observed |
|---|---|---|
| T194–T197, T203–T204 | Match an independent integer mixer. Reject invalid ranges and oversized exports. Keep signal classification isolated from cancellation. | Audio, listening and sidecar Cargo tests passed. Both active tracks survived cancellation, half ties rounded away from zero, clipped frames counted once, and the odd evidence field padded correctly. Clean file scans found no private canaries. |
| T198, T202, T205–T210 | Preserve recordings and last good drafts. Clamp gestures and invalidate derived results after edits. | Vitest passed metadata, replacement, stale write, locked arrangement, zero gain, trim reversal, history and revision checks. The project browser test resumed an unsigned draft and prepared the original request. |
| T200, T211–T219 | Preview the exact native master, including after rapid edits and reload. | The studio browser tests matched the native CLI hash for the edited three-part arrangement. A separate disposable 4,800-frame project matched every channel sample in the Web Audio buffer. Playback reached the end, the audio context closed and no render worker remained. Layout checks passed at 390, 790 and 1280 pixels. |
| T199, T201, T220–T226 | Enforce every permission combination and sign the current revision only. | The four rights rows, human review, wrong proof, source mutation, changed terms and incorrect recipient all behaved as specified. The writers rejected stale inputs independently. Disposable editor keys verified native digests and rejected wrong keys and changed confirmation. |
| T227–T232 | Recheck downloads independently. Keep signed editions separate and reproduce A. | Cancellation left no edition. An edit disabled delivery and reopening the saved edition restored it. The first byte comparison exposed reordered JSON fields. Encoding in the native v1 field order restored the exact original. Cold verification, backup conflict and both playback runs passed. All 26 fixture hashes matched. |

Validation used `cargo fmt --all -- --check`, `cargo clippy --offline --locked --workspace --all-targets -- -D warnings`, `pnpm typecheck`, `pnpm build` and `pnpm test`. The full test command passed 70 Cargo, 133 Vitest and 23 Playwright tests. The additional Web Audio sample test passed with `pnpm exec tsc --noEmit` and `pnpm exec playwright test studio.spec.ts`. The final `pnpm exec playwright test` run passed all 24 browser tests. Node reported the existing experimental SQLite warning and Vite flagged large embedded bundles. No new dependency, deployment, payment or participant contact was needed.

## Phase 6 · Offline recuts · 15 December 2026

Working tree on main based on `b3911e5`. See [US4 acceptance](../acceptance/us4.md) for purchase references, normalized findings, player results, limitations and the independent review handoff.

| Tasks | Expected | Observed |
|---|---|---|
| T233–T237 | Distinguish isolated signatures from genuine purchases. Reject unsupported edits and invalid evidence. | Initial replay failed on the absent recut, browser tests on the absent HTML and unit tests on missing modules. The completed matrix passed, including the relabeled original, unauthorized editor, expired use, changed terms, receipt swap and missing evidence. |
| T238–T242 | Work from local files and preserve the approved master. | Private and restored imports agreed. All 11 cut cases passed. The renderer matched every selected sample. The shared verifier enforced rights and rejected changed proof and scope. |
| T243–T246 | Preview, sign and deliver without a wallet, service or database. | Cold file tests passed. The contributor signed a quote and final consent. Out-of-range frame input initially left the old preview active. Added a regression check and cleared signing eligibility on invalid input. Inspected light desktop and dark narrow layouts at 1280 and 390 px. |
| T247–T248 | Verify the separate operator pilot and generate a cleared immutable demo. | Both authorized sessions passed. All 27 fixture hashes matched. Rebuilding the index produced identical bytes. No payment, external contact or publication occurred during this phase. |
| T249 | Repeat under independent disconnected reviewers. | Local native and browser findings, two players, sample hashes and standalone original passed. Review archives extracted and passed. The user accepted the local results and waived independent reviewer runs for Phase 6. No independent reviewer results were collected. |

`cargo fmt --all -- --check`, `cargo clippy --offline --locked --workspace --all-targets -- -D warnings`, `pnpm typecheck` and `pnpm test` passed. The full run included the build, 72 Cargo tests, 148 Vitest tests and 30 Playwright tests. Vite reported large embedded bundles and Node reported experimental SQLite. No dependency changes.

## Phase 7 • 15 December 2026

Main base ddc4c1d8 with working changes. [Candidate manifest](../release/checklist.md) and [requirements review](../release/criteria.md). Source input manifest SHA-256 51ce2a8022d2e5e1f72b4b548c77ca029042c8a9a4a3a3af114b13c9e7564da0.

| Work | Expected | Observed |
|---|---|---|
| T250–T262 | Bounded parsing, no false acceptance, accessible recovery and measured latency | Depth and claim checks moved before decoding. All 57 negative comparisons matched. Fixed focus return and quota feedback. Reduced single renderer peak to 237.1 MiB. Comparison and maximum peaks still exceeded target. |
| T263–T276 | Clean historical replay and checked distribution | Both roots passed 77 Cargo, 205 Vitest and 40 browser cases and 12 historical CLI checks. Rejected changed originals, binding drift and unsafe output. Fixed nested demo URLs, CSS source discovery and linker drift. Matched all 65 assets. Six ZIP inventories passed. Thirteen records initially lacked text. See the T268 follow-up below. |
| T277–T286 | Hosted wallet acceptance and independent offline review | Local service smoke test passed startup and restart. Two historical testnet orders verified. No new session, deployment, payment, hosted download or independent device. Mainnet excluded. |
| T287–T294 | Matched comparison and timed demonstration | Generated neutral materials and prepared the rubric and run sheet. No participants contacted, observations, rehearsal or video. |
| T295–T300 | Reproducible instructions and honest acceptance | Verified the candidate commands, extraction and CLI exit codes. No release freeze, publication or submission. |

Ran scripts/check-tools.ps1, cargo fmt --all -- --check, cargo clippy --offline --locked --workspace --all-targets -- -D warnings, pnpm typecheck, pnpm test, pnpm demo -Check -Port 5307, node tests/bench/offline.ts, scripts/smoke-collector.ps1, pnpm release and scripts/rehearse-phase2.ps1. See [clean export](../acceptance/clean-build.md). Vite reported large embedded assets. Node reported experimental SQLite. Stellar CLI warned about the deprecated TypeScript binding generator. The reviewed pinned version still matched the checked-in bindings.

### T268 follow-up • 15 December 2026

The [updated candidate](../release/checklist.md) has source manifest SHA-256 46222486c6d4b92a28b431c2a862e8603fe11c51f83034011df21a4ba67bc924. Five packages gained upstream texts and seven gained standard texts based on their declared licenses. Added the contract guest crate and bundler helper notices. The dependency inventory now has 684 records. HOT Wallet SDK remains undeclared and absent from the emitted browser code. The packaging check rejects missing notices on emitted packages.

Ran pnpm typecheck and pnpm release. Verified all six archive manifests and ten CLI outcomes after extraction. All 65 product files matched the preceding build. Tampering with a notice or adding the unresolved SDK to the isolated inventory stopped packaging. No UI changes, deployment or publication.
