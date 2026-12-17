# Workspace service

The optional workspace service manages team access and encrypted transfers. Local projects and offline verification work without signing in. Use separate browser profiles on shared devices.

## Wallet sign-in and invitations

Connect a Stellar Testnet wallet and approve the sign-in message. The public G address identifies the account. The service verifies a [SEP-53](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0053.md) signature over the sign-in purpose, site origin, network, wallet and random nonce. This proves direct key possession. It does not evaluate on-chain multisig thresholds. The challenge is bound to the browser by an HttpOnly cookie, expires in five minutes and can be used once. No payment is sent. Sign out explicitly when finished. Disconnecting the extension leaves the browser session active.

Restore the same wallet to return. StemProof cannot recover an account after permanent key loss.

In Team → People, choose a role and optionally limit access to a project. Assign an instrument for project musicians. The default method is **Shareable link**. Copy it immediately and share privately. The first eligible signed-in wallet to accept claims the role. Opening or dismissing the link leaves it usable. Choose **Wallet address** to send an Inbox invitation. Only that wallet can accept or decline it. Tell the recipient to check StemProof. Both types expire after 24 hours. Renew, replace or cancel pending invitations in People.

The sidebar counts pending invitations across workspaces. Opening Inbox leaves the count unchanged. Unread transfers belong to the selected workspace. Acceptance alone grants the listed role. Signing, key registration and payments require separate actions.

## Run

Install the locked dependencies at the repository root. Use Node 24 and a dedicated PostgreSQL database. Existing installations can keep the same database URL. Read [Wallet migration](#wallet-migration) before upgrading.

~~~powershell
if (!(Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
~~~

Fill in the blank settings in `.env`. Leave the reviewed testnet values intact. Use an HTTPS site with a same-origin API proxy. Keep secrets out of [the tracked template](../../.env.example), browser variables and source control. For deployed services use the runtime secret manager. Existing environment variables take precedence over the root file.

~~~powershell
pnpm --filter @stemproof/workspace-service check:env
pnpm --filter @stemproof/workspace-service start
~~~

The check validates local configuration without contacting providers. Startup connects to the configured providers, initializes PostgreSQL. Use an isolated environment for rehearsals. The web build does not load this service file. For managed trust, set only public `VITE_STEMPROOF_ROOTS` in the build shell as described in the [authority guide](../../docs/operations/full-orbit-trust.md#phase-4-operator-setup).

| Setting | Value |
|---|---|
| WORKSPACE_ORIGIN | Exact HTTPS origin of the studio without a trailing slash |
| WORKSPACE_NETWORK, WORKSPACE_PROFILE, WORKSPACE_CHECKOUT | testnet and the exact profile and checkout in [the reviewed deployment](../../packages/stellar/src/identity.ts) |
| DATABASE_URL | Dedicated PostgreSQL URL with `sslmode=verify-full` as its only option. Direct Supabase and shared pooler hosts use the [bundled CA](certs/prod-ca-2021.crt). Other PostgreSQL hosts use Node’s default trusted roots. |
| R2_ACCOUNT_ID, R2_BUCKET | Cloudflare account ID and private R2 bucket name |
| R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY | Bucket-scoped Cloudflare R2 access key pair |
| WORKSPACE_BIND, PORT | Optional listener overrides. Defaults to loopback port 8788. |

## Cloudflare R2

1. In Cloudflare, open **R2 Object Storage** and create a private bucket for StemProof. Leave public access disabled. Enter the account ID and bucket name in the root `.env`.
2. [Create an R2 API token](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** limited to this bucket. Save the Access Key ID and Secret Access Key in the two R2 key fields. The service uses these credentials directly. Keep them on the server.
3. For a standard bucket leave `R2_JURISDICTION` unset. For a restricted bucket use `eu`, `us` or `fedramp` as appropriate. The [S3-compatible client](https://developers.cloudflare.com/r2/get-started/s3/) derives the Cloudflare endpoint and uses region `auto`. No AWS account is required.

Startup checks configuration against the receipt service testnet identity and verifies R2 bucket access with HeadBucket, then migrates PostgreSQL. This does not authorize new purchases or certify the current ledger. Studio requires a compatible uncached /api/v1/capabilities response before offering sign-in or hosted transfers. Reload after restoring service.

Route /api/v1/* and the enabled /api/v2/spaces/* project operations on the same HTTPS origin to that listener. For automated issuance with a separate Heroku app, follow the [isolated signer setup](../signing-service/README.md). See [managed trust provisioning](../../docs/operations/full-orbit-trust.md#phase-4-operator-setup) for WORKSPACE_AUTHORITY, WORKSPACE_AUTHORITY_TOKEN and the independently distributed VITE_STEMPROOF_ROOTS. Preserve Origin and cookies. Disable proxy caching, query-string logging and request-body logging. Limit request rates and request size at the edge. /ready checks PostgreSQL only. Keep the API inaccessible publicly until deployment validation and independent review. Withhold the API route to disable hosted operations. Never disable receipt collection to roll back collaboration.

## Wallet migration

Back up the database and stop older workspace instances and notification workers before upgrading. The workspace service runs [the wallet migration](src/wallet-migration.sql) and [schema setup](src/schema.sql) in one transaction on startup. The migration role needs permission to alter the workspace tables and create a schema. Concurrent starts use the same transaction lock. If a lock times out or a schema conflict occurs, the transaction rolls back. Resolve the conflict before retrying.

Existing UUIDs, memberships, projects, trust records and encrypted file references remain in place. Previous identities have a null wallet and retain their former login fields under archived column names. A check constraint applies to new writes. Never infer account ownership from a payout address or a transfer key. The first successful sign-in with each wallet creates a separate account with no previous memberships.

The private schema `stemproof_archive` holds the previous sessions, login attempts, invitations and notification jobs. Keep it outside exposed API schemas. Do not restore old sessions or invitation tokens into the active tables. Verify that the new sessions, invitations and wallet challenges are empty immediately after cutover, and that each previously stored identity has a null wallet. Before reopening access, verify the server trusts the database CA and the testnet profile matches the reviewed build.

Run `pwsh -File apps/workspace-service/test.ps1 -Suite core` to rehearse the migration, forced rollback and restart on disposable PostgreSQL. If a committed upgrade must be reversed, preserve any new wallet activity separately and restore the pre-upgrade backup to an isolated database for review before switching traffic.

## Access and retention

Owners and admins manage invitations. Only owners grant admin access or change roles. Producers may invite musicians and clients to projects and manage their own invitations. Member sessions last 12 hours. Membership grants no signing or payment authority.

Only a project client confirms the campaign brief. Once the editor and three musicians have verified their wallets, the producer can activate the roster through the isolated signing service. Members can withdraw their own registration.

Project titles, public encryption keys, public wallet addresses, file type, size, timestamps and participants are server-visible. Use project codes. The client encrypts the payload with OpenPGP before upload. Confirm transfer fingerprints independently. Never trust a signer, a validator set or a campaign brief just because an account shared it. Enable private files under Team → Transfers or during roster enrollment. The browser creates a random OpenPGP key and protects it using HKDF-SHA-256 over a dedicated SEP-53 signature with a random salt. The signed text includes the site origin, workspace account, wallet address and a random transfer ID. Two matching signatures are required before initial registration. Later opens require one. The service stores the encrypted backup, salt, transfer ID, wallet address and public key. It never needs the unlock signature. Keep the original site origin stable and back up the database. Losing the wallet, switching to a signer that produces different signatures, changing the site origin or losing the encrypted backup can make existing files inaccessible. There is no server-side key recovery. Never log or share an unlock signature. Anyone with it and the stored backup parameters can decrypt the files.

The service denies access after revocation or expiry. A cleanup task deletes expired objects and retries failed deletions. Configure a bucket lifecycle backstop, including previous versions, and restrict backup retention. Revocation cannot erase downloaded files. The service keeps activity and transfer metadata. Establish a retention policy before onboarding real customers.

Project sync stores immutable encrypted snapshots separately from seven-day transfers. Back up the database and private bucket together. Retain snapshots for the project lifetime. See the [connected rehearsal](../../docs/acceptance/full-orbit-connected.md) for recovery, scope and provider limitations.

## Checks

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1` after pnpm bindings with Docker and Playwright Chromium installed. It builds a temporary browser client with an ephemeral public root and checks automatic project setup, export and session loss. It starts a disposable PostgreSQL instance bound to loopback, exercises the HTTP handlers, uses a temporary file store, tests signed challenges and concurrent invitation claims and checks real encryption, isolation and revocation. It does not contact other people. The hosted acceptance run requires message-signing Stellar wallets and a private bucket. Exercise sign-in and logout, both invitation methods, wrong-wallet rejection, two-device exchange, expiration and deletion on staging. Verify database and bucket restoration together, including revocation state, before enabling public access.
