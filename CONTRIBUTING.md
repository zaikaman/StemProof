# Extending StemProof

Use main. Start without a .env file or live keys. Run `pnpm demo` before installing dependencies (it fetches `browser.json.gz` from the GitHub Release or `STEMPROOF_DEMO_URL` on first run and verifies `demo/SHA256SUMS`) and stop it with Ctrl+C. It replays the historical pair. Follow [How to run](README.md#how-to-run) for Windows tools and the frozen install. Use a full clone for the history scan.

For an integration change, start with [standalone intake](sdk/README.md#standalone-checks). Add a case to [the consumer check](scripts/check-sdk.mjs) and compare the complete native, browser and Node reports. For a protocol change, edit the Rust constants first and run `node scripts/protocol-limits.mjs`. Include the regenerated TypeScript file. Keep application request envelopes separate from the [file limits](docs/architecture-decisions.md#byte-limits).

## Checks from the root

Install Docker with Linux containers, the [security tools](SECURITY.md), cargo-llvm-cov 0.9.4 and cargo-mutants 27.1.0. Allow Docker to pull PostgreSQL 17 and the pinned RustFS image. The workspace script creates random loopback ports and credentials. Never substitute the configured database. Use a clean PowerShell session.

```powershell
pnpm install --frozen-lockfile
cargo fetch --locked
pnpm exec playwright install --only-shell chromium
node scripts/protocol-limits.mjs --check
cargo fmt --all -- --check
cargo clippy --offline --locked --workspace --all-targets -- -D warnings
pnpm lint
pnpm typecheck
pnpm build
node scripts/check-sdk.mjs
pnpm quality
./apps/workspace-service/test.ps1 -Suite core
./scripts/smoke-collector.ps1
./scripts/mutation-rust.ps1 -Package stemproof-checkout -Jobs 2 -Output target/mutation-checkout
./scripts/mutation-rust.ps1 -Package stemproof-arrangement-checkout -Jobs 2 -Output target/mutation-arrangement
$modules = @{
    'stemproof-verification' = 'scope','campaign','permissions','settlement','transfers','policy','agreements','identity','reproduce'
    'stemproof-package' = 'evidence','signatures','digest'
    'stemproof-audio' = 'render','recipe'
}
foreach ($package in $modules.Keys) {
    foreach ($module in $modules[$package]) {
        $crate = $package -replace '^stemproof-', ''
        ./scripts/mutation-rust.ps1 -Package $package -File "crates/$crate/src/$module.rs" -Jobs 2 -Output "target/mutation-$crate-$module"
    }
}
pnpm mutation:ts
```

Keep the [workflow](.github/workflows/verify.yml) coverage and mutation thresholds. Inspect failures in dist/quality/report.md. Save proptest regression seeds and add the minimized input to the deterministic boundary cases. The generated tests use a fresh local host and an instrumented asset. They submit no transaction.

## Candidate rehearsal

After `pnpm build`, run `cargo test --locked --offline -p stemproof-arrangement-checkout --features private-offers compiled` to exercise both optimized arrangement contracts in the Soroban test host. The explicit source-account authorization test changes the final payee and amount separately and omits the third transfer. Each rejection must leave balances, events and settlement markers unchanged. Other cases simulate wallet authorization. All use a local asset with observable rollback. They submit no transaction. The browser signing vector is generated for each run.

Run `./scripts/rehearse-phase2.ps1 -Verifier ./dist/stemproof.exe -Trust fixtures/trust` for the [Spring transaction trace](docs/release/spring-trace.md). The rehearsal checks both campaign directions, compares the ledger, hash and payouts with the archived proofs, and exercises tampered evidence.

After `pnpm quality` on clean main, run `./scripts/reproduce-build.ps1` to repeat the Windows CI comparison. It builds the same commit in a separate temporary clone with the opposite Git autocrlf setting. Git checks out text with LF and preserves binary and byte-sensitive fixtures. The verifier build remaps absolute workspace and Cargo paths. Use the same pinned toolchain. A match covers the nine artifacts and both lockfiles listed in the manifest, not every platform or runtime.

Download the matching successful run's `stemproof-quality-<SHA>` and `stemproof-build` artifacts outside the checkout. Preserve their paths. CI downloads its own build and verifies the nine artifacts and both lockfiles against the Windows manifest. From the clean, independently built checkout run `node scripts/candidate.mjs --release <quality-directory>` with the quality directory's absolute path. This checks job outcomes and local file hashes, then repeats the full security scan. A different build hash requires investigation before sign-off. Retain the output alongside the downloaded report.

After approval to commit, clone main into an empty directory, record `git rev-parse HEAD` and verify a clean tree. Repeat the demo, setup and checks above. Run the [offline rehearsal](docs/guides/offline-rehearsal.md) and compare the two reports with the client's briefs. Retain command output, tool versions, results and SHA-256 values outside the checkout. Check the exact SHA in the workflow run, build manifest, cost file and candidate.json. Require every job to succeed and a fresh `node scripts/security.mjs --release` pass. A candidate summary covers CI only. A clean-clone rehearsal, publication and submission are separate steps.
