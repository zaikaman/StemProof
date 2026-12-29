# Reproduce the Full Orbit release

## Testnet rehearsal on 29 December 2026

One operator used the project’s Testnet accounts. The checks below distinguish the published source, the local release candidate and the [hosted deployment](deployments.md).

| Check | Result |
| --- | --- |
| Public clone at `41b8d7e` | Before installing dependencies, `pnpm demo -Check -NoOpen` checked 146 files and 83 previews. All 11 read-only Testnet and host checks passed. |
| Local release candidate | 215 Rust workspace tests, 874 Vitest tests, 93 Playwright tests and nine staged backend checks passed. The disposable fleet rehearsal passed. |
| PLONK rebuild | Started without generated browser bindings or the compiled public and private checkout files. `pnpm plonk:ci` reproduced the pinned parameters, checked a fresh proof and passed all 36 checkout tests and three filtered Rust verification tests. |
| Merged unit and browser coverage | 92.75% statements, 85.72% branches, 95.26% functions and 93.82% lines. The existing thresholds passed. |
| Public demo | Checked the Spring transaction and contract links, three payouts, playback, campaign switch, PDF, sample change and restore. All [eight Developers results](../../README.md#eight-interactive-checks) matched the guide. All 11 Testnet and host checks passed after promotion. |
| Downloaded verifier | Disconnected Chromium, switched the brief for both WAVs, then tested one private receipt with matching and mismatched commitments. |
| Verify CI at `08b3c2c` | [Run `52475973843`](https://github.com/zaikaman/StemProof/actions/runs/52475973843) passed 49/49 jobs (`2026-12-29T07:49:26Z` to `2026-12-29T07:59:30Z`): 215 Rust tests, 874 Vitest tests, 93 Playwright tests (0 skipped/flaky), 12/12 contract invariants, 59/59 adversarial parity cases, 53/53 WASM exports, native Rust line coverage 98.01%, merged TypeScript coverage 92.75% statements / 85.73% branches / 95.24% functions / 93.82% lines, independent Windows rebuild matching all 11 SHA-256 entries, dependency and secret scans passed. Mutation gates: contracts 319/319 (100.00%, 52 unviable), selected Rust modules 99.81% (1 missed in `policy.rs` 153/154, 43 unviable), TypeScript 1,079/1,079 (100.00%). |
| Deploy CI at `08b3c2c` | [Run `52477459364`](https://github.com/zaikaman/StemProof/actions/runs/52477459364) deployed `08b3c2c` to Heroku (`stemproof-backend` release `41b8cf87-7844-45b2-8cef-76bd194dbb2b`, build `0bd75a67-bdee-4191-b867-3d7e9f7a8774`, `/ready` passed) and Vercel (`dpl_2sS9kHrggCBEnAMa69vYVZQNuSHD`). |

[GitHub Actions](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) records CI results by revision. The passing run for `08b3c2caf5de3272d49bd98d0147c206dfd69da7` (`08b3c2c`, current `origin/main` revision before these doc edits) is [run `52475973843`](https://github.com/zaikaman/StemProof/actions/runs/52475973843), followed by [Deploy run `52477459364`](https://github.com/zaikaman/StemProof/actions/runs/52477459364); artifact checksums are recorded in [checklist.md](checklist.md#verified-release). Earlier runs on [`41b8d7e`](https://github.com/zaikaman/StemProof/actions/runs/52468486061) (cancelled after failures in `build-windows`, Playwright shards 1/3/5 and `coverage-report`) and [`d789761`](https://github.com/zaikaman/StemProof/actions/runs/52472694853) (failed in `quality-report`) were superseded by `08b3c2c`. Re-verify if a newer commit is submitted.

## Run locally

Use desktop Chromium, Node.js 24 and pnpm 10.22.0. The capsule runs directly from the checkout. No dependency installation or secrets are needed for the first two commands.

```powershell
node demo.mjs -Check
pnpm demo
```

Stop the server with Ctrl+C. For source and browser testing use [the Windows toolchain](../build/toolchain.md), Stellar CLI 30.0.1, Rust and PowerShell 7. Run the following from the root on main.

```powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
pnpm plonk:ci
pnpm demo:package
pnpm demo -BrowserCheck -NoOpen
node scripts/fixtures/index.mjs --check
pnpm lint
pnpm exec tsc --noEmit
pnpm -r run typecheck
pnpm exec vitest run
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --workspace --locked
pnpm exec playwright test --workers=4
pnpm verify:testnet --hosted
```

The package build uses the offline Cargo cache. Install the [build prerequisites](../build/toolchain.md) and fetch locked dependencies first. Keep `VITE_RECEIPT_ORIGIN` unset for the browser capsule. The [fleet rehearsal](../operations/fleet-upgrades.md) also requires full Git history.

The packaged demo browser check exercises playback, both brief choices, report download, tampering, restore, SDK download, catalog preview, offline WAV review and PLONK match/mismatch. Online checks query the live network and hosts. Read the [verification workflow](../../.github/workflows/verify.yml) for full coverage, mutation, browser shard and security jobs. Only a successful run on the submitted revision establishes CI status.

Rust contract mutation testing runs `stemproof-arrangement-checkout` with `--features v4`. Uncompiled and proven equivalent exclusions are maintained in [`.cargo/mutants.toml`](../../.cargo/mutants.toml) (including the v1 `__constructor` at `lib.rs:72`, `hash.rs:15`, `validate.rs:55` and `checkout/src/validate.rs:44`, `zk.rs:85`, `evidence.rs:49`, and `render.rs:140`), and [`scripts/mutation-rust.ps1`](../../scripts/mutation-rust.ps1) excludes the mutually exclusive `plonk` and `mpc` feature-gated items (`plonk.rs`, `mpc.rs`, `circuits/private-terms/plonk/verifier.rs`, and `lib.rs:85,89,93,97`) when mutating `--features v4`.
