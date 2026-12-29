# Staging and rollback

## Wallet checkout

The hosted Studio uses [the PLONK checkout](../release/deployments.md) through `/api/v3/`. Compare the published capabilities with [the registry](../../packages/stellar/src/deployment.ts) and the policy. Configure the base workspace and standalone collector identity from [.env.example](../../.env.example) and the [workspace record](../../fixtures/trust/deployment.json). Keep recovery jobs bound to their original orders.

There is no hosted enrollment, signing authority or managed root to provision. Recognition uses the reviewed deployment values and wallet-bound keys described in [trust boundaries](full-orbit-trust.md). For review decisions, set `REVIEW_SIGNING_SEED` and distribute the resulting public key with `node scripts/review-public-key.mjs`; rotation adds the new key before switching the secret.

A wallet signs UTF-8 text for both approval actions and session challenges. Approval actions are `publish stem`, `sign edition`, `sign permission` and `manage listing`, signed as `StemProof: <action>` plus a line feed and the lowercase 64-character hex digest. For session challenges, verify the [exact signed fields](signing.md#wallet-signing). The digest already commits to the reviewed inputs. Check those details in Studio before approving the message in the wallet. The contract checks final consent and the offline verifier checks the signed order and edition. A musician controls the payout wallet; a producer signs editions with the paying wallet. See [wallet signing](signing.md).

## Hosted release

Follow the [PLONK approval procedure](plonk.md). Verify the registered key and WASM before enabling orders.

The [deployment workflow](../../.github/workflows/deploy.yml) follows a successful Verify run for a push to main. It selects the verified build, checks Heroku readiness and deploys the static frontend to Vercel. Follow the [hosted runbook](vercel-heroku.md) for origins, configuration and the four proxy routes. Compare the served downloads with the build manifest for that exact revision. See the [submission checks](../release/checklist.md).

## Release checks

The following steps cover a separate static site and standalone SQLite collector. The hosted workspace uses PostgreSQL for receipt jobs.

No provider credentials belong in the build or browser.

1. Confirm the approved deployment, exact HTTPS studio and collector origins, validator membership, code and native asset contract. Review [wallet dependency advisories](../build/dependencies.md). Pin the release source and keep the prior studio archive, collector image digest, database and object bucket snapshot. Keep historical contract profiles available for existing orders.
2. Build from main using [the Windows toolchain](../build/toolchain.md). For a standalone static build, set only the public `VITE_RECEIPT_ORIGIN` to the approved bare HTTPS origin before `pnpm release`; leave the default loopback configuration for local use only. Confirm the studio `_headers` allows that origin and testnet RPC. Varial uses the local extension. No wildcard wallet host is needed. Downloaded HTML has its own offline policy.
3. For a standalone SQLite collector, build Linux amd64 using `apps/receipt-service/Dockerfile` from the repository root (`docker compose up --build --wait receipts`). Stage an isolated UID 1000 persistent `/data` volume, writable `/tmp` and read-only container. Follow the [collector runbook](collector.md). Set exact `RECEIPT_ORIGINS` and `RECEIPT_PROFILE` server-side. Terminate HTTPS, disable caching on receipts, probe `/ready`, check restart and confirm no new job can broadcast.
4. For the hosted site, deploy the verified `dist/product/studio` bundle through [Vercel and Heroku](vercel-heroku.md) (`pnpm build:vercel` and `scripts/package-vercel.mjs`). Keep all real workspace trust files and private media out of the static site; publish only the checksum-pinned example inputs under `examples`. The [workspace service](../../apps/workspace-service/README.md) runs separately. Compare served bytes and policy headers with the deployment record. Test the extension with explicit approval, wallet signing and recovery. Download the kit to a fresh device, verify out-of-band checksums and disconnect.
5. Stop new checkout first on error. Continue existing collection. Restore the previous compatible static archive and matching origin rules, then roll back the workspace and collector only after checking database compatibility and preserving new jobs. Never replace a volume with an older snapshot while newer payments remain outstanding. Reconcile every pending hash. Rebuild manifests on any byte change. Keep additive review, permission, sync and webhook tables and existing object keys during rollback.
