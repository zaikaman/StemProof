# Vercel and Heroku

Host the frontend on one HTTPS origin and proxy `/api/v2`, `/api/v3`, `/api/v4` and `/v1/receipts` to the backend. There is one web process. Set REVIEW_SIGNING_SEED for service-signed review decisions. See [trust boundaries](full-orbit-trust.md#decision-signing-and-rotation).

## Heroku

Use Node 22.18+ (Heroku stages Node 24.x) and pnpm 10.22.0. Build the shared WASM bindings first. Set EXNODE_LINUX to the pinned Linux amd64 collector binary from the collector stage of apps/receipt-service/Dockerfile. Run **node scripts/fetch-clap-encoder.mjs** (or set CLAP_ENCODER to the verified file) so **target/clap/&lt;checksum&gt;** and its Apache-2.0 notice (**fixtures/receipts/upstream/LICENSE**) are staged. Run **node scripts/package-heroku.mjs** to stage the backend under dist/heroku. The deployment workflow caches and verifies both binaries, installs the staged dependencies and includes the approved audio, grant metadata, policy and validator file.

Supply WORKSPACE_ORIGIN, WORKSPACE_NETWORK, WORKSPACE_PROFILE and WORKSPACE_CHECKOUT from the frontend origin and [deployment](../../fixtures/trust/deployment.json). Set DATABASE_URL with sslmode=verify-full, R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY through private runtime configuration. See [.env.example](../../.env.example). Restrict R2 access to the designated bucket. Configure request limits for the public upload endpoint. No legacy issuer or Playground variables are required.

Start one web dyno. Check `/ready` on Heroku. Through the frontend proxy, check `/api/v2/capabilities` for the three-slot profile and `/api/v3/capabilities` for the unified v4 arrangement profile. For each prefix, check `/stems` for the catalog and compare `/trust` with the independently approved contract, validator hash and epoch. Every live policy uses the current Testnet head plus the reviewed coverage span as its upper ledger bound. Keep the downloaded policy for historical verification. Pause new orders and recheck deployment and quorum after a reset.

## Vercel

Set WORKSPACE_API_ORIGIN to the exact HTTPS backend origin without a trailing slash, then run **pnpm build:vercel**. The staged public directory contains static assets and downloads. The [proxy rules](../../scripts/package-vercel.mjs) forward workspace API and receipt requests while allowing the hosted Studio to upload client review files directly to WORKSPACE_API_ORIGIN (adding it to `connect-src` and the `stemproof-api-origin` meta tag on hosted HTML entrypoints only, never on offline downloads) to avoid proxy buffering and throttling. Check the offline demo and a wallet-free preview before switching traffic. Use the [isolated live test](../../apps/workspace-service/README.md) before a release. Preserve all existing database tables and R2 objects on rollback.

## Marketplace release checks

Compare the base workspace identity with its configured profile and the Studio response at `/api/v3/capabilities` with the [PLONK deployment](../release/deployments.md). Run `pnpm verify:testnet --hosted` before announcing the release. The backend controls access to private objects. Keep the bucket private, exclude authorization queries and review tokens from logs, and retain the existing database and object store across releases.

Follow the [campaign walkthrough](../guides/campaign-workflow.md). Check Marketplace preview playback, Studio swap, Dashboard sales and a separate client review session. Hash routes stay in the browser. Verify that all four rewrites preserve paths and queries. Only marked previews and their audio alias get immutable audio caching. An unsigned POST to an original endpoint must return 403. Check private, no-store responses on originals and review downloads and verify that a revoked link stops working. Compare the downloaded WAV against an independently obtained brief and validator policy offline.
