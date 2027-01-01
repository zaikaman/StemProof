# Marketplace and workspace service

Node 22.18+ serves the signed Testnet catalog, private reviews, encrypted Studio sync, permissions, arrangement APIs and hosted receipt collector. Run **pnpm bindings** from the repository root before starting. Supply the variables in [the environment template](../../.env.example) through the service environment. Keep storage credentials and database URLs out of the frontend. The local checks below do not load the root environment file.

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

The workspace identity stays pinned to the base Testnet profile. The [registry](../../packages/stellar/src/deployment.ts) selects the catalog epoch for new arrangements. Route the v4 key, smart account and compliance endpoints alongside the catalog. Verify the relevant contract and policy before signing. A standing grant only authorizes its signed terms. Quarantine failed or unknown agent reviews and refer changes in rights to the musician.

The hosted PostgreSQL collector blocks unseen hashes after 24 hours and removes those unobserved jobs after 48 hours. Completed proofs have no automatic expiry here. Set a retention policy for the database, private objects and backups, and verify exports before removing evidence. See [collector metrics](../../docs/operations/collector.md#reading-operational-metrics).

The service exposes `/ready`, catalog and wallet routes under `/api/v2`, including `/api/v2/permissions`, `/api/v2/reviews`, `/api/v2/sync`, musician reports and `/api/v2/auth/nonce`. It serves receipt routes at `/v1/receipts/:profile/:hash` with an optional `/bundle` suffix. The unified v4 catalog uses `/api/v3`, including `/api/v3/capabilities`. Supervisor uses `/api/v3/supervisor`. The `/api/v4` prefix includes PQ key, smart account, agent payment and compliance routes. For older purchases, use the [profile-specific recovery prefix](../../packages/stellar/src/deployment.ts) selected by `arrangementApi`. The [API contract](../../specs/marketplace-platform/contracts/marketplace-api.md) lists feature endpoints; [catalog](src/catalog.ts), [permissions](src/permissions.ts), [reviews](src/reviews.ts), [sync](src/studioSync.ts) and [routing](src/workspace.ts) are authoritative for the mounted route set. Publish multipart fields named `metadata` and `audio`. [The signed catalog](../../fixtures/catalog.json) shows metadata. Public order writes require a matching successful RPC result. Order registration excludes private terms and briefs. Producers can explicitly share them through a client review.

The SQL schema only creates missing tables. Signed seeds are idempotent. R2 keys use fresh UUIDs and conditional writes. On insert failure only a new upload with no associated database row is eligible for cleanup.

Keep the entire object bucket private. Both `/preview` and `/audio` serve the same filtered, periodically marked WAV. Existing listings gain previews on first access. When deploying over a previous public audio endpoint, purge cached `/audio` responses at the edge. Previously downloaded copies and the public demo fixtures remain available.

Each `/original` request requires a fresh SEP-53 `download_original` challenge for that stem ID. The service checks the publisher wallet or the payer, order ID and stem membership in the RPC-confirmed order table. It checks the original PCM digest before responding with private, non-cacheable audio. Exclude signed query strings from access logs. The [API contract](../../specs/marketplace-platform/contracts/marketplace-api.md) documents the request fields.

## Private reviews

Exclude `/api/v2/reviews/*` paths, query strings and request bodies from access logs and analytics. The SPA receives the token in the URL fragment and sends it in the API path. PostgreSQL stores its SHA-256 digest. Keep `reviews/` private in R2. The service rejects expired or revoked tokens immediately and prunes their audio, brief and kit on startup and every 15 minutes. Feedback and the latest decision remain visible to the authenticated producer.

Send the metadata field first, then up to six ordered previews and an optional signed delivery. The service allows 24 MiB per preview, 96 MiB per signed WAV and 240 MiB for the whole request. Configure the reverse proxy to forward the body as a stream with sufficient size and time limits. Stem submissions keep their separate 24 MiB request cap.

The service checks the single-use wallet challenge and stages the upload record in one transaction before writing any file. Studio uses the parallel staged upload API (`POST /api/v2/reviews/uploads`, concurrent `PUT .../files/:slot` or `8 MiB` multipart `PUT .../parts/:partNumber`, `POST .../complete`, `POST .../commit`, and `DELETE .../uploads/:id` on abort) directly against `WORKSPACE_API_ORIGIN` when configured so multi-megabyte uploads bypass frontend proxy buffering and stay below router request timeouts. The single-request `POST /api/v2/reviews` endpoint remains available for API callers and tests. For licensed deliveries on `POST /api/v2/reviews`, it looks up the order in parallel with streaming, overlaps preview and deliverable uploads using up to four concurrent 8 MiB multipart parts, validates preview headers and computes SHA-256 while reading, and verifies the contiguous delivery buffer in memory without downloading it back from R2. On staged commit and direct calls to `publishStagedReview` without pre-verified metadata, it reads back staged objects concurrently and checks their digests and license. It publishes the link and version rows in a single atomic SQL statement that consumes the staging record. Failed requests wait for in-flight uploads, abort multipart transfers and remove completed objects. An hourly staging expiry lets the existing cleanup job abort leftover multipart uploads and recover abandoned objects after a crash. Keep an R2 lifecycle rule for incomplete multipart uploads in case the process exits before sending an abort. The service needs permission for multipart create, upload, complete and abort as well as object read, write and delete.

## Encrypted Studio sync

The existing startup migration adds `studio_workspaces`, `studio_sessions`, `studio_objects` and producer-only source references on review versions. Deploy the service first. Use the existing private bucket and PostgreSQL connection. Forward the Authorization header over HTTPS and disable caching for `/api/v2/sync/*`. The browser needs secure-context WebCrypto, IndexedDB and Web Locks.

A single-use wallet challenge opens a one-hour session. The server stores only a token digest and derives ownership from the session. After checking the wallet signature, the service provisions or reads a random 32-byte account key in the private R2 `studio-keys/` prefix and returns it over HTTPS. Do not log response bodies, cache these routes, expose this bucket publicly or apply an expiration rule to that prefix. The browser keeps the key in memory and encrypts a versioned workspace snapshot. The service can decrypt synced work. If a key is missing or an older passphrase-protected workspace already has data, sync fails closed. Preserve the original data and recovery files. PostgreSQL stores the ciphertext and revision. R2 holds separately encrypted, authenticated chunks of recordings and purchase backups. The encrypted snapshot carries their keys. The wallet signing key never enters the sync service. Published reviews and catalog purchases still follow their own access rules. Producer project IDs and draft digests are navigation hints and never grant entitlement.

A compare-and-swap transaction checks ownership and upload completion for every chunk before replacing the snapshot. The service limits the encrypted envelope to 16 MiB, files to 4 MiB per chunk and each wallet to 4 GiB including staged data. A snapshot can reference 4,096 chunks. Uncommitted and superseded chunks expire after 24 hours. The service checks for cleanup every 15 minutes. Keep the bucket private and include the database and bucket together in disaster recovery. Set deployment request and abuse limits for public access. Per-wallet quotas do not bound the number of wallets.

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1 -Suite core` from the repository root after generating the bindings, CLI and offline verifier. The checks use disposable PostgreSQL, temporary storage, Chromium and a local S3-compatible service. They do not require production credentials.

## Supervisor

The hosted Supervisor page stores conversations in browser storage by workspace. Chat sends the message, up to 12 recent messages, current preview titles and price, and Studio track count to the configured provider. The current profile mounts `/api/v3/supervisor` before the v3 rewrite. The offline editor and verifier do not import the hosted panel. A disabled service reports configuration guidance at `GET /api/v3/supervisor/capabilities`.

Configure only these server values for the provider. Do not put the credential in Vite, the browser, command arguments, error reports or version control.

| Variable | Value |
| --- | --- |
| AI_BASE_URL | HTTPS OpenAI-compatible API base including the API version, without query, credentials or fragment |
| AI_API_KEY | Server bearer credential |
| AI_MODEL | Provider chat model identifier (for example `gpt-6-luna`; validated for safe characters, max 128) |
| AI_VIDEO_MODEL | Optional provider video model identifier for `/v1beta/models/<model>:generateContent` (for example `gemini-3.5-flash-lite`). Omit to disable native MP4 video analysis. |

Restart the workspace service. A fresh `pnpm dev` process reads just those values from the root .env for its disposable backend. If an older catalog is already listening, restart that catalog first. For production use the normal service startup after configuring the service environment. The existing schema initialization adds supervisor_calls and preview_vectors. No purchase or permission table is changed by Supervisor. To roll back, remove `AI_BASE_URL`, `AI_API_KEY` or `AI_MODEL` and restart every replica. Keep the tables, projects and orders.

### Access and limits

- A signed one-hour guest token is valid only for public search and chat. Chat can suggest an action but cannot authorize payment or change a project. New sessions are possible. The shared database ceiling limits all actors together. Studio uses the existing one-hour signed workspace session for privileged calls. Invalid or expired bearer credentials fail closed. Reconnect to continue. The browser authorizes the local commit separately.
- `POST /turn` allows 16 KiB of JSON, 1,600 characters of text, up to 64 clip descriptions and at most 24 changes. Whole structured replies only, 1,200 output tokens, 64 KiB response limit, 45 seconds per request and no autonomous tool rounds. The service never sends credentials from the editor to either model. The only outbound credential is the configured gateway bearer.
- PostgreSQL serializes reservations across replicas. The initial policy allows 50 starts per UTC day, five per guest session and 15 per wallet, up to three concurrent requests and one per actor. The crash lease expires after 60 seconds. Failures, canceled work, retries and frame fallbacks consume reservations. A retry gets a new UUID. Duplicate UUIDs are rejected while retained. Old rows are pruned on new reservations after two days. The ledger contains UUID, keyed actor digest, time, running state and token count when available. It contains no media or conversation. These are operational limits. They do not guarantee a currency cap. Configure spending controls on the provider account separately.
- A model can propose edits by clip number, a relative voiceover reduction or a timed edition. Only the client compiles a complete candidate. Search and licensing use signed grants and integer stroops. Prices exclude network fees. The editor checks active public listings again and validates relevant campaign offers with the existing permission functions. A signed offer locked to another recipe blocks its use. License review and final checkout remain authoritative. PDF text, scene descriptions and similarity have no permission authority.

### Media handling

Install a maintained FFmpeg binary on the service PATH for media decoding. Run the service with least privilege and bounded resources. Decode runs with a pipe-only protocol allowlist, independent process deadline, pixel and frame limits, and no inherited provider keys. Keep private or confidential client material out until the operator verifies CheapKeyAI retention, training, deletion, subprocessor and upload terms. Cancel stops pending client work. A request already received by a provider cannot be recalled.

- The authenticated media endpoint accepts a single bounded in-memory payload up to 4,100,000 bytes. The server stores neither chat history nor media uploads. Larger files are rejected. The browser keeps the local picture and manual markers. Reuse reviewed notes locally or explicitly send again. Replacing the reference clears its analysis. There is no background re-upload or cross-session media reuse.
- The MP4 limit is 3,000,000 bytes before base64, 120 seconds and 2,073,600 pixels. When `AI_VIDEO_MODEL` is set, the native Gemini-compatible route receives the complete MP4, including sound. Scene labels and times are estimates. Review them before adding markers. With separate consent a failed technical attempt can trigger one chat-model request with at most 12 silent, reduced JPEGs. Refusal, session errors, withdrawal and quota failures do not trigger fallback. Unsupported codecs and non-streamable files may fail local validation.
- Artwork is resized to at most 512 pixels per side. PDF.js extracts up to 1,600 characters across the first ten pages locally. Only displayed text goes to the configured chat model after a send action. The critique uses locally rendered preview measurements. It does not establish that a model heard the music. Standalone audio uploads remain disabled.
- CLAP compares a mono 48 kHz reference in a browser worker. Center crop ten seconds or repeat whole short passages then zero-pad. Both paths use a 1,024-sample Hann window, 480-sample hop, 64 Slaney bands and normalized 512-value embeddings. No reference audio or reference vector is sent. Optional assets are cached separately from projects. Metadata matching remains available if assets, worker or vectors are missing.

### Optional preview index

Run from the repository root. The download verifies the pinned SHA-256. The backfill writes preview vectors to the configured database. Select an authorized deployment explicitly. Leave production credentials out of local rehearsals.

~~~powershell
node apps/workspace-service/prepare-vectors.mjs --download
node apps/workspace-service/prepare-vectors.mjs --backfill
~~~

Install the encoder in target/clap on each serving replica and keep the [notices](../../THIRD_PARTY_NOTICES.md) with it. Run the second command after schema startup and repeat as an independent maintenance job after catalog changes. It reads active current-profile protected previews, checks their hashes, computes missing or changed vectors and reports failures. A paused or changed listing cannot serve a stale vector. The endpoint returns up to 250 active vectors. The publisher never waits for indexing. No model is downloaded by offline verification, ordinary browsing or checkout.

### Rehearsal and status on 21 December 2026

For an isolated rehearsal, install the repository prerequisites, build bindings, install FFmpeg and Playwright Chromium, and use a local PostgreSQL 17 installation or Docker. The following commands download the pinned encoder and run the integration test with a new database and temporary storage. The launcher reads only those AI settings from .env, starts Studio on loopback port 5342, checks preview rankings and runs the browser walkthrough. It shuts down the service and removes the disposable storage on completion. Leave any production database settings out of the shell.

~~~powershell
node apps/workspace-service/prepare-vectors.mjs --download
node apps/workspace-service/test/supervisor.live.mjs --live
~~~

Run the opt-in tools only against the project-controlled test inputs. The browser rehearsal requires a fresh disposable seeded service with FFmpeg, an indexed catalog, Playwright Chromium and a loopback Studio origin. It uses a fresh built-in Testnet session and copies only its own guest draft to the disposable account. It does not submit a purchase.

~~~powershell
node --env-file=.env scripts/check-supervisor.mjs --live
node scripts/check-preview-rank.mjs http://127.0.0.1:8788
node tests/live/supervisor.mjs http://localhost:5173 --live
node --test apps/workspace-service/test/supervisor.test.ts
~~~

| Capability | Observation |
| --- | --- |
| Luna text, stream, strict JSON, tool choice and cancellation | Successful individual probes. The service uses validated whole replies. Cancellation confirms client interruption only. Reported model names and token counts are provider statements. |
| Native video | The no-video control returned NONE after joining visible parts. One response placed the change on the correct side at two seconds but named the wrong color. Another request returned no usable cues. The app rehearsal produced reviewable cues. Verify each scene against the actual picture. |
| Browser workflow | Disposable runs passed search, protected playback, replacement, separate draft, wallet sync, local match, comparison, Agent, Undo, six-second preview, critique, PDF, picture and artwork. In one desktop Chromium run local matching took 2,408 ms cold and 1,353 ms warm with the encoder served over loopback. A separate Agent request timed out. No sustained reliability claim. |
| Audio listening | Disabled. Earlier direct audio tests had timeouts and wrong answers. Re-evaluate with isolated instruments, mixtures, timed changes and silence before considering it. |
| Retrieval | Among 23 eligible seeded references, a same-family result appeared in the top three for 9 with tempo and key and 14 with cosine similarity added. Excluded identical source digests. Misses were Lock In, Fresh Start, Hot Mustard, Folded Wings, Bent Corners, Glass Pad, Slow Tide, keys and bass. This tag-based check measures discovery only. |
| Remaining checks | External wallet rehearsal, physical-phone latency and memory, longer video cuts, full proxy limits, provider retention and spending controls, and a fresh producer-authorized three-payee Testnet purchase remain unverified. Historical settlement replay remains separate. |

The working-product and market-fit checks are the playable switch and reversible edit. The main risk is stale or overly restrictive results. Verify by changing a date or removing a required edit. For innovation and code quality, disconnect the network, switch the independent historical briefs and inspect the offline verdicts. AI cannot alter settlement, campaign evidence or the WAV.

## Webhooks

The workspace service supports one trusted receiver for the entire deployment. Keep it under operator control. Do not expose this stream directly to individual tenants. Leave both settings empty to disable it. Set STEMPROOF_WEBHOOK_URL to the exact HTTPS endpoint without credentials, query or fragment and STEMPROOF_WEBHOOK_SECRET to a high-entropy secret of at least 32 characters. Restart all workspace processes. Use a dedicated Postgres connection that accepts the custom startup parameter stemproof.webhook. Its value is the SHA-256 of the endpoint URL. The database never receives the signing secret.

Each committed insert produces one JSON event with schema stemproof/event/1, a UUID id, createdAt timestamp, type and data. Enabling delivery does not backfill history.

| Type | When recorded | Data |
| --- | --- | --- |
| payment.confirmed | First registration of a confirmed Testnet order | orderId, txHash, ledger, totalStroops (decimal string) |
| review.commented | New comment or reply | reviewId, versionId, commentId |
| review.decided | New decision | reviewId, versionId, status (approved or changes_requested) |

Use [receiver.mjs](../../sdk/receiver.mjs) before parsing JSON. Compute HMAC-SHA256 with the UTF-8 secret over the ASCII StemProof-Timestamp (Unix seconds), a period and the original request bytes. Compare the lowercase hex digest with the v1= value of StemProof-Signature in constant time. Reject timestamps more than five minutes from local time. Store the event by unique id in the same transaction as your processing queue before returning 2xx. Do not rely on ordering. Treat events as notifications and verify the delivery separately.

A worker claims up to eight rows every three seconds. Each request has an eight-second timeout. Redirects are rejected. Failed deliveries retry after 15 seconds, doubling the delay up to eight total attempts. Abandoned leases recover after 60 seconds. Successful rows are removed. An exhausted row remains in webhook_outbox for investigation. Monitor attempts >= 8 and rows whose destination differs from the configured hash. After correcting a delivery problem, reset attempts to 0 and due to now() for the affected event id only. Changing the endpoint leaves old events bound to their original destination. Rotate secrets in coordination with the receiver.

Run the isolated database rehearsal with node --test apps/workspace-service/test/webhooks.test.mjs. It uses disposable PostgreSQL and an in-process receiver.
