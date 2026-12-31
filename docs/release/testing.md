# Reproduce the Full Orbit release

## Testnet rehearsal on 29 December 2026

One operator used the project’s Testnet accounts. The checks below distinguish the published source, the local release candidate and the [hosted deployment](deployments.md).

| Check | Result |
| --- | --- |
| Public clone | Before installing dependencies, `pnpm demo -Check -NoOpen` verifies the packaged capsule files and previews. `pnpm verify:testnet --hosted` runs read-only Testnet and host checks. |
| Local release candidate | Runs the full Rust workspace, Vitest, Playwright, staged backend and disposable fleet rehearsal suites. See `dist/quality/report.md` after `pnpm quality` or CI artifacts for counts. |
| PLONK rebuild | Starts without generated browser bindings or compiled public and private checkout files. `pnpm plonk:ci` reproduces the pinned parameters, checks a fresh proof and runs the checkout and Rust verification tests. |
| Merged unit and browser coverage | Enforced against the configured thresholds in CI (`coverage-report`). |
| Public demo | Checks the Spring transaction and contract links, three payouts, playback, campaign switch, PDF, sample change and restore, all [eight Developers results](../../README.md#eight-interactive-checks), and read-only Testnet/host checks after promotion. |
| Downloaded verifier | Disconnected Chromium, switched the brief for both WAVs, then tested one private receipt with matching and mismatched commitments. |
| Verify CI | [Verify StemProof](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) reports revision-specific Rust, Vitest, Playwright, contract invariant, parity, WASM export, coverage, mutation, independent Windows rebuild checksums, dependency and secret scan results. |
| Deploy CI | [Deploy StemProof](https://github.com/zaikaman/StemProof/actions/workflows/deploy.yml) deploys verified `main` revisions to Heroku (`stemproof-backend`, checking `/ready`) and Vercel, recording release and deployment IDs per run. |

[Verify StemProof](https://github.com/zaikaman/StemProof/actions/workflows/verify.yml) and [Deploy StemProof](https://github.com/zaikaman/StemProof/actions/workflows/deploy.yml) are the source of truth for per-revision CI status, counts, coverage, mutation results, artifact checksums and deployment IDs. Only a successful run on the submitted revision establishes CI status.

## Run locally

Use desktop Chromium, Node.js 22.18+ and pnpm 10.22.0. No dependency installation or secrets are needed for the first two commands. On first run, `demo.mjs` downloads `demo/browser.json.gz` from the GitHub Release (or `STEMPROOF_DEMO_URL`) and checks `demo/SHA256SUMS`; subsequent runs use the local cache offline.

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

Rust contract mutation testing runs `stemproof-arrangement-checkout` with `--features v4`. Uncompiled and proven equivalent exclusions are maintained directly in [`.cargo/mutants.toml`](../../.cargo/mutants.toml), and mutually exclusive `plonk` and `mpc` feature-gated exclusions are maintained in [`scripts/mutation-rust.ps1`](../../scripts/mutation-rust.ps1).
