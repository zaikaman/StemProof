# Workspace service

The optional service handles workspace membership, invitations, shared project titles and encrypted transfers. It has no checkout, wallet, signing key or evidence verification endpoint. Drafts and recordings stay in this browser until you explicitly enable encrypted project sync or share a transfer. Switching accounts does not clear that browser's local projects. Use separate browser profiles on a shared device.

## Join from Inbox

In Team → People, choose the recipient’s Google address, project, role and instrument when required. **Email invitation** queues an email. **Create private invitation link** gives you a link to share and sends no email. Both options put the invitation in the recipient’s Inbox immediately, even if mail delivery fails.

Sign in with that Google account and open **Inbox**. You can do this before creating a workspace or connecting a wallet. Check the workspace, project, sender, role and expiry. Accept to open musician setup, campaign confirmation, project verification or the workspace Inbox. Decline asks for confirmation. Either choice consumes the link. If the invitation is missing, check the signed-in address, refresh and ask the sender whether it expired or was replaced. Use **Account** to create your own workspace.

The sidebar counts pending invitations across workspaces. Opening Inbox leaves the count unchanged. Unread transfers belong to the selected workspace. Acceptance alone grants the listed role. Signing, key registration and payments require separate actions.

## Run

Install the locked workspace dependencies from the repository root. Use Node 24 with a dedicated PostgreSQL database. The database role must be able to create the tables and indexes in src/schema.sql. Startup applies the additive schema. Before serving the new client, run the service migration with permission to alter invites and create indexes. It assigns a random UUID to existing rows, preserves their expiration times and adds unique ID and email/expiry indexes. On a large table, allow time for the backfill and table lock. For a local installation, run the following from the repository root. The copy step preserves an existing file.

~~~powershell
if (!(Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
~~~

Fill in the blank settings in `.env`. Leave the reviewed testnet values intact. Use an HTTPS site with a same-origin API proxy. Keep secrets out of [the tracked template](../../.env.example), browser variables and source control. For deployed services use the runtime secret manager. Existing environment variables take precedence over the root file.

~~~powershell
pnpm --filter @stemproof/workspace-service check:env
pnpm --filter @stemproof/workspace-service start
~~~

The check validates local configuration without contacting providers. Startup connects to the configured providers, migrates PostgreSQL and enables the mail worker. Use an isolated environment for rehearsals. The web build does not load this service file. For managed trust, set only public `VITE_STEMPROOF_ROOTS` in the build shell as described in the [authority guide](../../docs/operations/full-orbit-trust.md#phase-4-operator-setup).

| Setting | Value |
|---|---|
| WORKSPACE_ORIGIN | Exact HTTPS origin of the studio without a trailing slash |
| WORKSPACE_NETWORK, WORKSPACE_PROFILE, WORKSPACE_CHECKOUT | testnet and the exact profile and checkout in [the reviewed deployment](../../packages/stellar/src/identity.ts) |
| DATABASE_URL | Dedicated PostgreSQL database URL with sslmode=verify-full as its only option |
| OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET | Managed OpenID Connect web client. Register the exact studio origin plus /api/v1/callback. Require verified email and support the authorization code flow with PKCE. |
| SMTP_URL, MAIL_FROM | Authenticated smtps URL and sender |
| R2_ACCOUNT_ID, R2_BUCKET | Cloudflare account ID and private R2 bucket name |
| R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY | Bucket-scoped Cloudflare R2 access key pair |
| WORKSPACE_BIND, PORT | Optional listener overrides. Defaults to loopback port 8788. |

## Cloudflare R2

1. In Cloudflare, open **R2 Object Storage** and create a private bucket for StemProof. Leave public access disabled. Enter the account ID and bucket name in the root `.env`.
2. [Create an R2 API token](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** limited to this bucket. Save the Access Key ID and Secret Access Key in the two R2 key fields. The service uses these credentials directly. Keep them on the server.
3. For a standard bucket leave `R2_JURISDICTION` unset. For a restricted bucket use `eu`, `us` or `fedramp` as appropriate. The [S3-compatible client](https://developers.cloudflare.com/r2/get-started/s3/) derives the Cloudflare endpoint and uses region `auto`. No AWS account is required.

Startup checks configuration against the receipt service testnet identity before discovery. It checks the SMTP configuration and verifies R2 bucket access with HeadBucket, then migrates PostgreSQL. This does not authorize new purchases or certify the current ledger. Studio requires a compatible uncached /api/v1/capabilities response before offering sign-in or hosted transfers. Reload after restoring service.

Route /api/v1/* and the enabled /api/v2/spaces/* project operations on the same HTTPS origin to that listener. For automated issuance with a separate Heroku app, follow the [isolated signer setup](../signing-service/README.md). See [managed trust provisioning](../../docs/operations/full-orbit-trust.md#phase-4-operator-setup) for WORKSPACE_AUTHORITY, WORKSPACE_AUTHORITY_TOKEN and the independently distributed VITE_STEMPROOF_ROOTS. Preserve Origin and cookies. Disable proxy caching, query-string logging and request-body logging. Limit request rates and request size at the edge. /ready checks PostgreSQL only. Keep the API inaccessible publicly until deployment validation and independent review. Withhold the API route to disable hosted operations. Never disable receipt collection to roll back collaboration.

## Access and retention

Owners and admins manage invitations. Producers can invite a musician to a specific part and manage their own invitations. Studio requires sign-in with the verified email for new invitations. The mail worker retries unsent jobs until expiry. Queued or sent status does not confirm receipt. Only owners can grant admin and change member roles. Producers and administrators manage project titles and issue requests. Musicians respond to offers. Editors and project clients receive permitted deliveries. A legacy v1 guest receives a single-use email link scoped to one project. Treat the link as a secret. It expires after 24 hours. After acceptance guest access expires in seven days. Member sessions expire in 12 hours. Membership grants no signing or payment authority.

Only a project client confirms the campaign brief. Once the editor and three musicians have verified their wallets, the producer can activate the roster through the isolated signing service. Members can withdraw their own registration.

Project titles, public encryption keys, email addresses, file type, size, timestamps and participants are server-visible. Use project codes. The client encrypts the payload with OpenPGP before upload. Confirm transfer fingerprints independently. Never trust a signer, a validator set or a campaign brief just because an account shared it. Enable private files under Team → Transfers or during roster enrollment. The browser creates a random OpenPGP key and protects it using HKDF-SHA-256 over a dedicated SEP-53 signature with a random salt. The signed text includes the site origin, workspace account, wallet address and a random transfer ID. Two matching signatures are required before initial registration. Later opens require one. The service stores the encrypted backup, salt, transfer ID, wallet address and public key. It never needs the unlock signature. Keep the original site origin stable and back up the database. Losing the wallet, switching to a signer that produces different signatures, changing the site origin or losing the encrypted backup can make existing files inaccessible. There is no server-side key recovery. Never log or share an unlock signature. Anyone with it and the stored backup parameters can decrypt the files.

The service denies access after revocation or expiry. A cleanup task deletes expired objects and retries failed deletions. Configure a bucket lifecycle backstop, including previous versions, and restrict backup retention. Revocation cannot erase downloaded files. The service keeps activity and transfer metadata. Establish a retention policy before onboarding real customers.

Project sync stores immutable encrypted snapshots separately from seven-day transfers. Back up the database and private bucket together. Retain snapshots for the project lifetime. See the [connected rehearsal](../../docs/acceptance/full-orbit-connected.md) for recovery, scope and provider limitations.

## Checks

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1` after pnpm bindings with Docker and Playwright Chromium installed. It builds a temporary browser client with an ephemeral public root and checks automatic project setup, export and session loss. It starts a disposable PostgreSQL instance bound to loopback, exercises the HTTP handlers, uses a temporary file store, captures invitations in memory and checks real encryption, isolation and revocation. It does not contact other people. The hosted acceptance run requires a configured identity provider, SMTP and private bucket. Exercise sign-in and logout, guest invitation, wrong-wallet rejection, two-device exchange, expiration and deletion on staging. Verify database and bucket restoration together, including revocation state, before enabling public access.
