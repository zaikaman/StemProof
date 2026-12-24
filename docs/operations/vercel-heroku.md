# Vercel and Heroku

Host the frontend on one HTTPS origin and proxy /api/v2, /api/v3 and /v1/receipts to the backend. There is one web process. Set REVIEW_SIGNING_SEED for service-signed review decisions; see [trust boundaries](full-orbit-trust.md#decision-signing-and-rotation).

## Heroku

Use Node 24 and pnpm 10.22.0. Build the shared WASM bindings first. Set EXNODE_LINUX to the pinned Linux amd64 collector binary from the collector stage of apps/receipt-service/Dockerfile. Run **node scripts/fetch-clap-encoder.mjs** (or set CLAP_ENCODER to the verified file) so **target/clap/&lt;checksum&gt;** and its Apache-2.0 notice (**fixtures/receipts/upstream/LICENSE**) are staged. Run **node scripts/package-heroku.mjs** to stage the backend under dist/heroku. The deployment workflow caches and verifies both binaries, installs the staged dependencies and includes the approved audio, grant metadata, policy and validator file.

Supply WORKSPACE_ORIGIN, WORKSPACE_NETWORK, WORKSPACE_PROFILE and WORKSPACE_CHECKOUT from the frontend origin and [deployment](../../fixtures/trust/deployment.json). Set DATABASE_URL with sslmode=verify-full, R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY through private runtime configuration. See [.env.example](../../.env.example). Restrict R2 access to the designated bucket. Configure request limits for the public upload endpoint. No legacy issuer or Playground variables are required.

Start one web dyno. Verify /ready and /api/v2/capabilities. Check the signed catalog recordings through /api/v2/stems. Check /api/v2/trust against the independently approved contract, validator hash and epoch. Every live policy uses the current Testnet head plus the reviewed coverage span as its upper ledger bound. Keep the downloaded policy for historical verification. Pause new orders and recheck deployment and quorum after a reset.

## Vercel

Set WORKSPACE_API_ORIGIN to the exact HTTPS backend origin without a trailing slash, then run **pnpm build:vercel**. The staged public directory contains static assets and downloads. The proxy routes only the catalog and receipt endpoints. Check the offline demo and a wallet-free preview before switching traffic. Use the [isolated live test](../../apps/workspace-service/README.md) before a release. Preserve all existing database tables and R2 objects on rollback.

## Marketplace release checks

Compare the base profile `testnet-p30-20261218-v2-1` at `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ` and the arrangement profile `testnet-p30-20261221-v3-2` at `CB3FU4SL7D2SLSJ2WYIHYKKCDUZQSTQBI4MIOSNOKYF6REBAVI5LS4J7` against the [deployment records](../release/deployments.md) independently before trusting the API. The backend controls access to private objects. Keep the bucket private, exclude authorization queries and review tokens from logs, and retain the existing database and object store across releases.

Follow the [campaign walkthrough](../../README.md#work-with-a-new-campaign). Check Marketplace preview playback, Studio swap, Dashboard sales and a separate client review session. Hash routes stay in the browser. Verify that the three rewrites preserve paths and queries. Only marked previews and their audio alias get immutable audio caching. An unsigned original request must return 403. Check private, no-store responses on originals and review downloads and verify that a revoked link stops working. Compare the downloaded WAV against an independently obtained brief and validator policy offline.
