# Isolated testnet signer

Use a separate Heroku app with a single Basic web dyno, separate access controls and a trusted buildpack.
The Node service imports a non-extractable Ed25519 key. Heroku config vars remain available to authorized
operators, classic builds and code running in that app. This is application isolation, not hardware custody.
A shared Heroku administrator can control both apps.

From the repository root on main, install with pnpm install --frozen-lockfile. Run
./apps/signing-service/package.ps1 and deploy .local/authority.tar.gz through the Heroku Platform Builds
API to the signer only. The allowlist excludes workspace routes, credentials, local files and provisioning
scripts. The nested manifest and lockfile are for the archive root. For local development use
pnpm --filter @stemproof/workspace-service start:authority with AUTHORITY_PKCS8_FILE, a local reader
and a separate development profile. Do not load the production .env into tests.

1. Have a database administrator create a dedicated stemproof_signer login with no inherited roles,
   ownership, write or schema creation privileges. Set default_transaction_read_only on,
   search_path pg_catalog,public, statement_timeout 3000 and a connection limit appropriate for four
   pooled connections. Check PUBLIC privileges and apply [column grants](grants.sql). Use the primary
   with verified TLS and the enrolled provider CA. The signer checks access on startup.
2. Only for an approved new issuer, run ./apps/signing-service/provision.ps1 with -App, -FirstLedger,
   -LastLedger and -Expires (UTC ISO). Use an empty signer app. It requests the dedicated database URL
   through hidden input and sets AUTHORITY_READ_DATABASE, AUTHORITY_PKCS8, WORKSPACE_AUTHORITY and
   WORKSPACE_AUTHORITY_TOKEN. Never run the internal key generator directly or log its output.
3. Verify the public profile and deployment independently. GET /health returns 204 after startup.
   POST /sign accepts authenticated JSON up to 32 KiB and limits authenticated calls to 30 per minute
   per process. Test rejection of an unknown project. Copy only WORKSPACE_AUTHORITY and
   WORKSPACE_AUTHORITY_TOKEN to the backend using a private configuration transfer. On outage,
   check database access, expiry and signer health. There is no local fallback.
4. Distribute the public issuer and publicKey independently in VITE_STEMPROOF_ROOTS. Preserve earlier
   roots. Rotate with a separately staged issuer and non-overlapping ledger window, fresh enrollment and
   a coordinated backend switch. Plan withdrawals before retiring the previous signer. Never overwrite a
   root to recover a lost key. Retain prior public roots for historical checks.

Run ./apps/workspace-service/test.ps1 with Docker for the enrollment, browser and checkout tests.
Pipe signed packet JSON to node apps/signing-service/verify.mjs ISSUER PUBLIC_KEY SPACE PROJECT current
or use historical for archived coverage. Continue with the Rust CLI to check the signed policy's
validators, purchase and WAV. The envelope alone cannot prove a payment or copyright ownership.

Authorization uses one parameterized PostgreSQL statement for a consistent snapshot. Enrollment signatures
bind keys and payout accounts to specific statements. A database writer can still fabricate accounts with
its own keys, rewrite an unsigned client confirmation, suppress a revocation or roll back history.
Withdrawal is requested before the workspace commits its transaction. The signer checks policy membership
and revocation shape but relies on the workspace for actor consent. A stolen token can therefore request
constrained withdrawals and disrupt service. Keep the client brief independent and check offline evidence.
