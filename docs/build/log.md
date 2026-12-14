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
