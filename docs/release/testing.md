# Reproduce the Full Orbit release

## Testnet rehearsal on 29 December 2026

The operator ran the demo locally and against the public site. Both walkthroughs downloaded the offline verifier, disconnected Chromium, flipped the WAV verdicts and checked mismatched and matching private briefs. A separate copy of the required demo files started with Node alone. The hosted SDK, verifier HTML, proving key, two masters, two private receipts, WAV policy and example checksum list matched the staged files byte for byte.

Local checks passed for 215 Rust workspace tests, 874 Vitest tests, 40 selected browser tests, nine staged backend checks, PLONK parameter verification and the disposable fleet rehearsal. All eleven live network and host checks passed. These results apply to the local working tree. Full GitHub Actions verification of the published revision remains pending.

## Run locally

Use desktop Chromium, Node.js 24 and pnpm 10.22.0. The capsule runs directly from the checkout. No dependency installation or secrets are needed for the first two commands.

```powershell
node demo.mjs -Check
pnpm demo
```

Stop the server with Ctrl+C. For source and browser testing use [the Windows toolchain](../build/toolchain.md), Stellar CLI 30.0.1, Rust and PowerShell 7. Run the following from the root on main.

```powershell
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
pnpm exec playwright test tests/e2e/full-orbit-offline.spec.ts tests/e2e/landing.spec.ts tests/e2e/developers.spec.ts tests/e2e/site.spec.ts tests/e2e/zk-compliance.spec.ts tests/e2e/confidential-erc7984.spec.ts --workers=2
pnpm verify:testnet --hosted
```

The package build uses the offline Cargo cache. Install the [build prerequisites](../build/toolchain.md) and fetch locked dependencies first. Keep `VITE_RECEIPT_ORIGIN` unset for the browser capsule. The [fleet rehearsal](../operations/fleet-upgrades.md) also requires full Git history.

The browser check exercises playback, both brief choices, report download, tampering, restore, SDK download, catalog preview, offline WAV review and PLONK match/mismatch. Online checks query the live network and hosts. Read the [verification workflow](../../.github/workflows/verify.yml) for full coverage, mutation, browser shard and security jobs. Only a successful run on the submitted revision establishes CI status.
