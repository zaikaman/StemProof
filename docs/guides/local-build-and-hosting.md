# Build and verify locally

## Windows x64 source build

The optional source rebuild targets **Windows x64**. Install Git, PowerShell 7 (`pwsh`), MSVC C++ Build Tools with the Windows SDK, rustup, Node.js 22.18+ and pnpm 10.22.0. The [Rust toolchain file](../../rust-toolchain.toml) selects Rust 1.93.0, `wasm32v1-none` for Soroban and `wasm32-unknown-unknown` for the browser.

Install **Stellar CLI 30.0.1** and **wasm-bindgen CLI 0.2.130** using the [Windows downloads and checksums](../build/toolchain.md). Put the executables on `PATH` or in `$env:LOCALAPPDATA\StemProof\tools\bin`. You can stop before the exnode instructions for the offline demo.

Run these setup commands in PowerShell with network access.

~~~powershell
git clone https://github.com/zaikaman/StemProof.git
Set-Location StemProof
rustup show active-toolchain
cargo fetch --locked
pnpm install --frozen-lockfile
~~~

**Rebuild and open the source preview.**

~~~powershell
pnpm demo:source
~~~

It builds the contracts, native verifier and browser apps, checks the deployment hashes, replays the archived multitrack purchase and opens [the comparison on localhost](http://127.0.0.1:5173/#listen). Leave the terminal running. Press Ctrl+C to stop.

After browser, WASM or catalog changes, run `pnpm demo:package` to refresh the local demo capsule (`demo/browser.json.gz`, gitignored), its checksum in `demo/SHA256SUMS` and [license notices](../../demo/notices.zip). Attach the capsule, notices and `DEMO-SHA256SUMS` to the GitHub Release so `demo.mjs` can fetch and verify it on first run. The fast launcher uses the local snapshot until you delete or rebuild it. The native CLI is available through the source build.

| If you want to... | Use |
| --- | --- |
| Choose another port and open the browser yourself | `pnpm demo -NoOpen -Port 5307`, then [open the comparison](http://127.0.0.1:5307/#listen) |
| Check the packaged walkthrough, Studio and disconnected verifier | `pnpm exec playwright install chromium` once, then `pnpm demo -BrowserCheck -Port 5307` |
| Smoke-test the full source build and served files | `pnpm demo:source -Check -Port 5307` with Playwright Chromium installed |
| Use a standalone file after building | Open `dist/product/offline/verifier.html` or `dist/product/offline/studio-offline.html` in Chromium |
| Check a master from a script | Run [the native verifier](offline-rehearsal.md) at `dist/stemproof.exe` |

The build resolves Cargo dependencies offline. If it reports a missing crate, repeat `cargo fetch --locked` online. For a CLI mismatch, check `stellar --version` and `wasm-bindgen --version` against the pins above, including any copies in the local tools directory.

## Full local test suites and quality harness

Run from a clean shell without live Stellar credentials or verification overrides.

~~~powershell
pnpm exec playwright install chromium
cargo fmt --all -- --check
cargo clippy --offline --locked --workspace --all-targets -- -D warnings
pnpm typecheck
pnpm test
pnpm quality
~~~

`pnpm test` runs Cargo, Vitest, a product build and Chromium. For focused checks, use `pnpm test:cargo`, `pnpm test:signing`, `pnpm test:service`, `pnpm test:replay` or `pnpm test:browser`. The separate `test:testnet` path is operator-only and excluded from the deterministic suite. `pnpm verify:testnet` is read-only and zero-key (excluded from offline `pnpm test`).

`pnpm quality` writes `dist/quality/report.md`, `verification-matrix.json`, `contract-invariants.json`, `build-manifest.json`, `coverage/coverage-summary.json` and `report.json`. Required checks must pass. CI requires a clean checkout. [Security checks](../../SECURITY.md) block deployment for unresolved findings. Only transient advisory failures may produce a warning after two retries.

After `pnpm build`, run [`node scripts/check-sdk.mjs`](../../scripts/check-sdk.mjs) to install the packed SDK in a temporary project, typecheck the browser adapter and compare Node reports with the native CLI. The build stages downloads in `dist/product/studio/integrations`.

For additional Docker integration checks (Linux containers required), build first:

~~~powershell
pnpm build
./apps/workspace-service/test.ps1 -Suite core
./scripts/smoke-collector.ps1
~~~

## Connected development and hosting

### Disposable local workspace

After the build setup above, start Docker Desktop and install the [pinned exnode binary](../build/toolchain.md) at `$env:LOCALAPPDATA\StemProof\tools\bin\exnode.exe` or set `EXNODE_PATH` to its absolute path.

~~~powershell
pnpm dev
~~~

Open [Marketplace on localhost](http://localhost:5173/#marketplace). The [launcher](../../scripts/dev.mjs) starts a disposable PostgreSQL 17 catalog, temporary recording storage, the API and receipt service on port 8788, and Vite on 5173. It reuses an existing local catalog if one is running. Leave `WORKSPACE_API_ORIGIN` unset for local startup. Ctrl+C stops the services it started. Disposable listings and order history disappear. Testnet transactions persist independently.

### Hosted configuration

The [environment template](../../.env.example) lists configuration names. Keep secrets in the server environment. Never put a wallet secret in frontend variables.

| Purpose | Configuration |
| --- | --- |
| API identity | `WORKSPACE_ORIGIN` is the exact frontend origin. `WORKSPACE_NETWORK`, `WORKSPACE_PROFILE` and `WORKSPACE_CHECKOUT` must match the [service configuration](../../apps/receipt-service/src/config.ts). The service checks its base profile separately from [Studio's arrangement profiles](../../packages/stellar/src/deployment.ts). |
| Storage | `DATABASE_URL` with `sslmode=verify-full`, `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and optional `R2_JURISDICTION`. Keep the bucket private. |
| Routing and receipts | `WORKSPACE_API_ORIGIN` for the frontend proxy, `WORKSPACE_BIND` and `PORT` for the service, `EXNODE_PATH` for a custom collector path. |
| Review operations | `REVIEW_SIGNING_SEED` for service-signed decisions and optional `REPORT_OPERATORS` for moderation. Follow [key rotation and verification](../operations/full-orbit-trust.md#decision-signing-and-rotation). |
| Optional webhooks | Set `STEMPROOF_WEBHOOK_URL` and `STEMPROOF_WEBHOOK_SECRET` together on the server. Use a dedicated HTTPS endpoint and a high-entropy secret of at least 32 non-whitespace characters. Leave both unset to disable delivery. |
| Optional Supervisor | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` and optional `AI_VIDEO_MODEL` on the server. Restart after changes. Checkout and verification work without them. |

See the [workspace service guide](../../apps/workspace-service/README.md), [Vercel and Heroku packaging](../operations/vercel-heroku.md) and [collector operations](../operations/collector.md) for deployment, storage, media processing and rollback.
