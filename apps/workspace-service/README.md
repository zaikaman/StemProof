# Catalog and receipt service

Node 24 serves the signed Testnet catalog and the archive collector. Run **pnpm bindings** from the repository root before starting. Supply the variables in [the environment template](../../.env.example) through the service environment. Keep storage credentials and database URLs out of the frontend. The local checks below do not load the root environment file.

## Disposable local run

Run **pnpm dev** from the repository root with Docker Desktop running. Install the pinned exnode binary at `$env:LOCALAPPDATA/StemProof/tools/bin/exnode.exe` on Windows or set `EXNODE_PATH`. Open http://localhost:5173/#dashboard. The launcher starts PostgreSQL 17, the catalog and receipt service on port 8788, then Vite. Ctrl+C stops the services it started and removes the disposable container. Recordings use a temporary directory. Local listings and history reset on restart. Stellar transactions still use Testnet.

If a local catalog is already running, **pnpm dev** reuses it. Setting `WORKSPACE_API_ORIGIN` directs Vite to that backend and skips local catalog startup. Use **pnpm dev:catalog** for the backend alone or **pnpm dev:verifier** for the frontend alone.

On Windows use PostgreSQL 17 with its bin directory in PATH. Set PGTESTPASSWORD to a new disposable password and initialize the cluster with password authentication. Set EXNODE_PATH to the pinned Windows exnode binary. Use PowerShell from the repository root.

~~~powershell
$dir = Join-Path $env:TEMP ("stemproof-v2-" + [guid]::NewGuid().ToString("N") + "-pg")
initdb -D $dir -U postgres -E UTF8 --locale=C -A scram-sha-256 -W
pg_ctl -D $dir -l "$dir/postgres.log" -o "-h 127.0.0.1 -p 55731" -w start
$env:EXNODE_PATH = "$env:LOCALAPPDATA/StemProof/tools/bin/exnode.exe"
node apps/workspace-service/test/marketplace.live.mjs 55731
~~~

Start **pnpm dev** separately. The service uses a new schema per run, local temporary files and loopback port 8788. Set STUDIO_ORIGIN if the browser uses a different origin from http://127.0.0.1:5173. Stop the service and use **pg_ctl -D $dir -w stop** when finished. Use **--check** for idempotent seeding and route validation without a collector. Run **pnpm build** and install Playwright Chromium before **./apps/workspace-service/test.ps1 -Suite core**. The wrapper starts disposable PostgreSQL 17 and RustFS containers on loopback. It uses the production S3 adapter with generated test credentials. It checks that an interrupted multipart upload leaves no pending parts, publishes three signed two-minute stems, renders their marked previews and submits a client review. The signed delivery in this CI test is the existing historical A recording with an extra RIFF JUNK chunk to exercise a 60 MiB transfer. Its signed audio and receipt remain unchanged. The reviewer approves, downloads and checks the exact file with Chromium offline and the native CLI.

## Marketplace rehearsal

After `pnpm build`, start Docker Desktop, install Playwright Chromium and set EXNODE_PATH to the pinned collector. From the repository root run `node apps/workspace-service/test/marketplace.live.mjs`. Leave port 5279 free. The command starts a disposable PostgreSQL 17 container and temporary object storage. It creates a browser-local Testnet wallet, reviews three signed recordings in Studio, pays 6 test XLM plus fees and checks the downloaded WAV and evidence in the CLI. The archive checkpoint can take several minutes.

Each fresh run can pay again. A named run only resumes an existing Studio payment. To resume, set STEMPROOF_PILOT_DIR to the printed run name and repeat the command. Keep the ignored .local browser profile, journal and private files together. Never publish them.

### Seven-edition Testnet rehearsal

Set `$env:STEMPROOF_LIVE_EDITIONS = 'yes'` before running the marketplace rehearsal above. A fresh run repeats each First Session recording three times and pays once for the 45-second master. To repeat the checks without another purchase, keep this option enabled and set `$env:STEMPROOF_PILOT_DIR` to the printed run identifier. Use a run created with this option. Resume requires the original wallet profile and a transaction still available to Testnet RPC.

Studio signs seven edits, reusing a saved signature for an identical edition. The instrumental and clean checks mute the keys throughout or for seconds 3–4 respectively. The pack has no vocals. A single rehearsal operator creates local review links, records test decisions, checks the latest status and verifies each saved decision against its WAV. The temporary service and its links expire when the run ends. Review keys and decisions belong to that run only. Copy the evidence before resuming if you need to retain an earlier review history.

Find the private results under `.local/<deployment epoch>/live-<run identifier>/`. The offline browser exports `delivery-matrix.json` and `matrix.png`. The rehearsal brief selects all seven edits and excludes the master. The CLI checks the same files. Keep the private backups, wallet profile and originals out of source control.

## CLI wallet test

The operator test uses external CLI Testnet keys outside the repository. Use the pinned Stellar CLI in the local tools directory and Friendbot-funded keys named standing-0 and standing-3 under the Stellar configuration directory **$env:LOCALAPPDATA/StemProof/standing-v2**. Use only dedicated test accounts. The web application never receives the keys.

For the separate v2 contract regression, with port 8788 free, append **--settle RUN-NAME** to the catalog command. A new name authorizes a new purchase for 9 test XLM plus the network fee. Reuse the same name for recovery. The script checks the signed transaction and balance deltas, waits for exnode, and verifies the exported WAV against matching and conflicting briefs. It stores the journal under the ignored .local directory. The test signs with CLI-managed keys and does not automate wallet extensions.

For the full two-minute Testnet purchase, use **--settle RUN-NAME --long-review** with dedicated keys **standing-0** through **standing-3**. This mode repeats the three cleared fixture recordings to two minutes, publishes each grant, settles the same 9 test XLM purchase, signs the full-length edition and checks the downloaded private WAV against the original brief in Chromium and the CLI. Use the same mode and run name when resuming. The live pilot uses disposable local file storage. The separate CI test exercises multipart object storage.

## Public API

The service exposes /ready, /api/v2/capabilities, /api/v2/trust, /api/v2/stems, /api/v2/stems/:id/preview, /api/v2/stems/:id/original, /api/v2/orders and /v1/receipts/:profile/:hash with an optional /bundle suffix. Publish multipart fields named metadata and audio. [The signed catalog](../../fixtures/catalog.json) shows the metadata format. Public order writes require a matching successful RPC result. Order registration excludes private terms and briefs. Producers can explicitly share them through a client review.

The SQL schema only creates missing tables. Signed seeds are idempotent. R2 keys use fresh UUIDs and conditional writes. On insert failure only a new upload with no associated database row is eligible for cleanup.

Keep the entire object bucket private. Both `/preview` and `/audio` serve the same filtered, periodically marked WAV. Existing listings gain previews on first access. When deploying over a previous public audio endpoint, purge cached `/audio` responses at the edge. Previously downloaded copies and the public demo fixtures remain available.

Each `/original` request requires a fresh SEP-53 `download_original` challenge for that stem ID. The service checks the publisher wallet or the payer, order ID and stem membership in the RPC-confirmed order table. It checks the original PCM digest before responding with private, non-cacheable audio. Exclude signed query strings from access logs. The [API contract](../../specs/marketplace-platform/contracts/marketplace-api.md) documents the request fields.

## Private reviews

Exclude `/api/v2/reviews/*` paths, query strings and request bodies from access logs and analytics. The SPA receives the token in the URL fragment and sends it in the API path. PostgreSQL stores its SHA-256 digest. Keep `reviews/` private in R2. The service rejects expired or revoked tokens immediately and prunes their audio, brief and kit on startup and every 15 minutes. Feedback and the latest decision remain visible to the authenticated producer.

Send the metadata field first, then up to six ordered previews and an optional signed delivery. The service allows 24 MiB per preview, 96 MiB per signed WAV and 240 MiB for the whole request. Configure the reverse proxy to forward the body as a stream with sufficient size and time limits. Stem submissions keep their separate 24 MiB request cap.

The service checks the single-use wallet challenge before writing any file. It uploads 8 MiB parts sequentially, validates preview headers and computes SHA-256 while reading. The verifier needs contiguous input, so the service reads back only the staged signed WAV for the license and digest check. It publishes the link in the transaction that consumes the staging record. Failed requests abort in-progress uploads and remove completed objects. An hourly staging expiry lets the existing cleanup job recover abandoned objects after a crash. Keep an R2 lifecycle rule for incomplete multipart uploads in case the process exits before sending an abort. The service needs permission for multipart create, upload, complete and abort as well as object read, write and delete.

## Encrypted Studio sync

The existing startup migration adds `studio_workspaces`, `studio_sessions`, `studio_objects` and producer-only source references on review versions. Deploy the service first. Use the existing private bucket and PostgreSQL connection. Forward the Authorization header over HTTPS and disable caching for `/api/v2/sync/*`. The browser needs secure-context WebCrypto, IndexedDB and Web Locks.

A single-use wallet challenge opens a one-hour session. The server stores only a token digest and derives ownership from the session. After checking the wallet signature, the service provisions or reads a random 32-byte account key in the private R2 `studio-keys/` prefix and returns it over HTTPS. Do not log response bodies, cache these routes, expose this bucket publicly or apply an expiration rule to that prefix. The browser keeps the key in memory and encrypts a versioned workspace snapshot. The service can decrypt synced work. If a key is missing or an older passphrase-protected workspace already has data, sync fails closed. Preserve the original data and recovery files. PostgreSQL stores the ciphertext and revision. R2 holds separately encrypted, authenticated chunks of recordings and purchase backups. The encrypted snapshot carries their keys. The wallet signing key never enters the sync service. Published reviews and catalog purchases still follow their own access rules. Producer project IDs and draft digests are navigation hints and never grant entitlement.

A compare-and-swap transaction checks ownership and upload completion for every chunk before replacing the snapshot. The service limits the encrypted envelope to 16 MiB, files to 4 MiB per chunk and each wallet to 4 GiB including staged data. A snapshot can reference 4,096 chunks. Uncommitted and superseded chunks expire after 24 hours. The service checks for cleanup every 15 minutes. Keep the bucket private and include the database and bucket together in disaster recovery. Set deployment request and abuse limits for public access. Per-wallet quotas do not bound the number of wallets.

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1 -Suite core` from the repository root after generating the bindings, CLI and offline verifier. The checks use disposable PostgreSQL, temporary storage, Chromium and a local S3-compatible service. They do not require production credentials.
