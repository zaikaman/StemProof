# Workspace service

The optional service handles workspace membership, invitations, shared project titles and encrypted transfers. It has no checkout, wallet, signing key or evidence verification endpoint. Local drafts and recordings stay in the current browser. Switching accounts does not clear that browser's local projects. Use separate browser profiles on a shared device.

## Run

Install the locked workspace dependencies from the repository root. Use Node 24 with a dedicated PostgreSQL database. The database role must be able to create the tables and indexes in src/schema.sql. Startup applies the additive schema. Place the following values in the service environment through your secret manager.

| Setting | Value |
|---|---|
| WORKSPACE_ORIGIN | Exact HTTPS origin of the studio without a trailing slash |
| WORKSPACE_NETWORK, WORKSPACE_PROFILE, WORKSPACE_CHECKOUT | testnet and the exact profile and checkout in [the reviewed deployment](../../fixtures/trust/deployment.json) |
| DATABASE_URL | Dedicated PostgreSQL database URL with sslmode=verify-full as its only option |
| OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET | Managed OpenID Connect web client. Register the exact studio origin plus /api/v1/callback. Require verified email and support the authorization code flow with PKCE. |
| SMTP_URL, MAIL_FROM | Authenticated smtps URL and sender |
| S3_ENDPOINT, AWS_REGION, WORKSPACE_BUCKET | Private HTTPS path-style S3 endpoint, region and dedicated private bucket |
| AWS credentials | Supply the runtime identity through the AWS SDK credential chain. Scope read, write and delete to this bucket. |
| WORKSPACE_BIND, PORT | Optional listener overrides. Defaults to loopback port 8788. |

Startup checks configuration against the receipt service testnet identity before discovery. It verifies SMTP authentication and bucket access (grant HeadBucket through scoped ListBucket), then migrates PostgreSQL. This does not authorize new purchases or certify the current ledger. Studio requires a compatible uncached /api/v1/capabilities response before offering sign-in or hosted transfers. Reload after restoring service.

Run `pnpm --filter @stemproof/workspace-service start`. Route /api/v1/* and the enabled /api/v2/spaces/* project operations on the same HTTPS origin to that listener. See [managed trust provisioning](../../docs/operations/full-orbit-trust.md#phase-4-operator-setup) for WORKSPACE_AUTHORITY, WORKSPACE_AUTHORITY_TOKEN and the independently distributed VITE_STEMPROOF_ROOTS. Preserve Origin and cookies. Disable proxy caching, query-string logging and request-body logging. Limit request rates and request size at the edge. /ready checks PostgreSQL only. Keep the API inaccessible publicly until deployment validation and independent review. Withhold the API route to disable hosted operations. Never disable receipt collection to roll back collaboration.

## Access and retention

Owners and admins manage invitations. Only owners can grant admin and change member roles. Producers and administrators manage project titles and issue requests. Musicians respond to offers. Editors and reviewers receive permitted deliveries. A guest receives a single-use email link scoped to one project. Treat the link as a secret. It expires after 24 hours. After acceptance guest access expires in seven days. Member sessions expire in 12 hours. Membership grants no signing or payment authority.

Project titles, public encryption keys, email addresses, file type, size, timestamps and participants are server-visible. Use project codes. The client encrypts the payload with OpenPGP before upload. Confirm transfer fingerprints independently. Never trust a signer, a validator set or a campaign brief just because an account shared it. Register a new transfer key from an encrypted backup. Retain previous encrypted backups separately for previous transfers. Key rotation affects future transfers. There is no server-side key recovery.

The service denies access after revocation or expiry. A cleanup task deletes expired objects and retries failed deletions. Configure a bucket lifecycle backstop, including previous versions, and restrict backup retention. Revocation cannot erase downloaded files. The service keeps activity and transfer metadata. Establish a retention policy before onboarding real customers.

## Checks

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1` after pnpm bindings with Docker and Playwright Chromium installed. It builds a temporary browser client with an ephemeral public root and checks automatic project setup, export and session loss. It starts a disposable PostgreSQL instance bound to loopback, exercises the HTTP handlers, uses a temporary file store, captures invitations in memory and checks real encryption, isolation and revocation. It does not contact other people. The hosted acceptance run requires a configured identity provider, SMTP and private bucket. Exercise sign-in and logout, guest invitation, key rotation, two-device exchange, expiration and deletion on staging. Verify database and bucket restoration together, including revocation state, before enabling public access.
