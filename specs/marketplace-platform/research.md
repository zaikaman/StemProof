# Research & Architectural Decisions: StemProof Music Marketplace Platform

**Feature:** `specs/marketplace-platform`
**Date:** 2026-12-18
**Branch:** `main`

---

## 1. Self-Owned Stems in Soroban Checkout (`contracts/checkout` v2.1)

- **Decision:** Allow up to two slots in a 3-slot checkout to have `x.payee == payer` when `x.min_price == 0 && x.price == 0` (or when a producer's own published stem is used as a self-owned stem with `price == 0` on-chain), skip calling `sac.transfer(payer, &x.payee, ...)` for self-owned slots, continue verifying all 3 `StandingGrant` signatures and distinct `source` digests, bind all 3 slots in `order_digest`, and require at least 1 external paid slot (`paid_count >= 1`, `total > 0`) so no zero-value wash order can settle.
- **Rationale:** Currently `contracts/checkout/src/validate.rs` (`x.payee == *payer`) and `StudioWorkspace.tsx` block any producer from including a stem they just published under their own wallet. Allowing `payee == payer` with `price == 0` and skipping the redundant self-transfer lets a 1-wallet judge test `Publish Stem -> Mix with 2 Catalog Stems -> Atomic Checkout` seamlessly while keeping the 3-stem cryptographic binding and on-chain verification intact.
- **Alternatives Considered:**
  1. *Allowing non-zero self-transfers (`payer -> payer`):* Rejected because Soroban SAC self-transfers waste budget/events and distort musician sales earnings metrics.
  2. *Forcing producers to switch to a second wallet for Publish vs. Studio:* Rejected because requiring two wallets breaks the 1-account judge experience.

---

## 2. Instant Single-Wallet Testnet Session Mode (`packages/stellar/src/sessionWallet.ts`)

- **Decision:** Add a single-account browser-local Testnet Session Wallet (`sessionWallet.ts`) storing one non-extractable Web Crypto `Ed25519` keypair in IndexedDB (`stemproof.sessionWallet`), auto-funded on demand via Stellar Testnet Friendbot (`fundTestnetAccount`), implementing the exact same `PayoutWallet` interface (`account`, `walletId: 'session'`, `sign`, `signApproval('publish stem' | 'sign edition' | 'manage listing', digest)`, `funded`, `balance`, `disconnect`) alongside external wallets (`varial`, `xbull`, `lobstr`, `hana`, `albedo`).
- **Rationale:** Unlike the deleted 5-role Playground (which forced 90 clicks and 10 reloads across 5 identities), a single auto-funded Testnet producer/musician wallet takes zero extension setup and lets any judge execute real Soroban transactions, publish stems, manage their dashboard, and inspect live Stellar Expert links in seconds.
- **Alternatives Considered:**
  1. *External wallets only:* Rejected because judges reviewing on clean browsers without Freighter/Varial installed cannot run live Testnet checkouts.
  2. *Custodial server-side signing:* Rejected because it violates StemProof's non-custodial Constitution Principle V.

---

## 3. Deterministic Local Musical & Legal Compatibility (`audioAnalysis.ts` + `compatibility.ts`)

- **Decision:** Compute deterministic local DSP features directly from normalized 48 kHz mono PCM on upload in `apps/studio/src/catalog/audioAnalysis.ts`:
  - **BPM (60–180 range):** Half-wave rectified spectral-flux / energy-envelope onset strength followed by lag autocorrelation with octave-folding normalization.
  - **Musical Key:** Windowed DFT chromagram mapped onto Krumhansl-Schmuckler major/minor key profiles and converted to Camelot wheel notation (e.g., `8A` / `A minor`, `11B` / `A major`).
  - **Energy & Duration:** Normalized RMS energy (`0.0..1.0`) and exact frame count.
  - Pre-fill editable BPM, Musical Key, and Genre fields on `#publish` so musicians can confirm or override estimates before signing.
  - Score candidate stems against the current mix in `apps/studio/src/catalog/compatibility.ts` using:
    `score = round(0.55 * musicalScore(bpmRatio, camelotDistance, durationFit) + 0.45 * legalScore(requiredEditFlags, stem.allowedFlags))`
    while separating **Hard Legal Conflicts** (`(requiredFlags & !allowedFlags) !== 0`) so a conflict surfaces ranked replacements that satisfy all active mix edits + highest musical fit, with a 1-click **Swap** action that preserves the other two tracks.
- **Rationale:** Pure client-side deterministic DSP costs zero external API calls, works offline, and combines musical fit with cryptographic license permissions—the exact intersection no competitor offers.
- **Alternatives Considered:**
  1. *Server-side ML inference or LLM tagging:* Rejected due to latency, external dependency risk, and non-determinism.
  2. *Pure tag matching without DSP:* Rejected because user-uploaded WAVs often lack embedded BPM/key tags.

---

## 4. Protected Lossless Originals & Public Previews

- **Decision:** On `POST /api/v2/stems`, validate and store the lossless canonical 48 kHz 16-bit mono PCM WAV privately in R2 under `catalog/<id>.wav`, and deterministically synthesize a protected public audition preview (`previews/<id>.wav`) using `apps/workspace-service/src/previewAudio.ts` (low-pass band-limiting to 8 kHz + periodic subtle amplitude/tone marker every 4 seconds, keeping exact frame count and 48 kHz mono WAV alignment so pre-purchase Studio mixing aligns sample-for-sample in time).
  - `GET /api/v2/stems/:id/preview` is public and cached aggressively (`immutable`).
  - `GET /api/v2/stems/:id/original` is strictly gated: returns `403` unless the caller provides either:
    1. A verified buyer request (`?payer=<G>&orderId=<hex64>&nonce=<id>&sig=<sep53>`) where `license_orders` + live Soroban `settled(payer, order_id)` (or verified RPC ledger lookup) confirms the settled purchase includes `stem.id` and `nonce` prevents replay; OR
    2. A fresh single-use SEP-53 signature from the stem's publishing `payee_wallet`.
  - After checkout settles in Studio, Studio fetches the verified lossless originals via `GET /api/v2/stems/:id/original`, verifies each source SHA-256 against `grant.source`, and renders + signs the final licensed WAV from lossless audio.
- **Rationale:** Prevents free scraping of commercial lossless masters while keeping Marketplace browsing frictionless and pre-purchase mixing timing-accurate.
- **Alternatives Considered:**
  1. *30% truncated previews:* Rejected because truncated clips cannot be mixed across a full 60s–120s arrangement before purchase.
  2. *Serving lossless files publicly with UI-only gating:* Rejected because `curl` bypasses UI gating immediately.

---

## 5. Musician Dashboard & Immutable Listing Lifecycle

- **Decision:** Keep signed `StandingGrant` records strictly immutable in Postgres (`catalog_stems`) and R2 so previously settled licenses and offline verifications never break. Support listing lifecycle management via:
  - Additive columns on `catalog_stems`: `active boolean NOT NULL DEFAULT true`, `unlisted_at timestamptz`, `replaces_stem_id uuid REFERENCES catalog_stems(id)`.
  - Additive column on `license_orders`: `item_payouts jsonb NOT NULL DEFAULT '[]'::jsonb` storing `[{slot, stemId, payee, priceStroops}]` at settlement verification time so Musician Dashboard earnings, per-stem sales counts, and best-sellers aggregate cleanly in SQL.
  - Wallet-authenticated mutations (`POST /api/v2/stems/:id/unlist`, `PUT /api/v2/musicians/:wallet`) using single-use 5-minute SEP-53 challenges stored in `action_nonces` (same wallet-only trust model, zero second auth stack).
- **Rationale:** Musicians can retire stems or publish revised prices/permissions cleanly without mutating historical signed grants.
- **Alternatives Considered:**
  1. *In-place updates to price/flags on existing rows:* Rejected because mutating price/flags breaks the musician's original signed `StandingGrant` signature.

---

## 6. Producer Workspace Local Persistence (`apps/studio/src/orders/db.ts`)

- **Decision:** Upgrade Dexie IndexedDB schema additively (`db.version(2)`) to add `projects`, `mixVersions`, `favorites`, and `collections` tables alongside existing `orders` and `proofs`. Auto-save the active Studio arrangement, selected stem IDs, and campaign brief with a 350ms debounce keyed by active project ID, restoring automatically on reload. Compute license expiration alerts locally from settled `orders` (`validUntil` timestamps) with a 30-day / 7-day / expired status badge and a 1-click **Re-license for New Campaign / Dates** action that pre-populates Studio with the same 3 stems and brief.
- **Rationale:** Local IndexedDB persistence keeps drafts, arrangements, and private campaign agreements completely private on the producer's device (Constitution Principle V) while providing instant zero-latency recovery.
- **Alternatives Considered:**
  1. *Server-synced drafts with login sessions:* Rejected because it reintroduces account friction and puts private campaign agreements onto hosted servers unnecessarily.

---

## 7. Private Client Review Links (`apps/workspace-service/src/reviews.ts`)

- **Decision:** Implement capability-token-protected client review sessions without creating client accounts:
  - Producer creates a review link (`POST /api/v2/reviews`) authenticated via SEP-53 nonce for their wallet, uploading rendered preview mix WAVs for 1+ saved versions (up to 16 MiB per version preview) plus optional authorized deliverable metadata (`deliverableAllowed`, `orderId`, `expiry`).
  - Backend generates a 256-bit random capability token (`crypto.randomBytes(32).toString('base64url')`), stores only `SHA-256(token)` in `review_links.token_digest`, and returns the shareable URL (`/#review/<token>`) once to the producer.
  - Client opens `/#review/<token>` with zero login/wallet: streams version preview audio, compares versions, posts timestamped comments (`POST /api/v2/reviews/:token/comments`), submits `approved` or `changes_requested` decision (`POST /api/v2/reviews/:token/decision`), views verified settlement summary when attached, and downloads the authorized deliverable WAV + `brief.json` + review kit (`GET /api/v2/reviews/:token/deliverable`) if `deliverable_allowed = true` and the link is active and unexpired.
  - Producer can revoke the link immediately (`POST /api/v2/reviews/:id/revoke`).
- **Rationale:** Gives external ad agencies/clients a zero-friction review experience while preserving offline cryptographic WAV verification as the ultimate proof artifact.
- **Alternatives Considered:**
  1. *Client wallet sign-in + OpenPGP encrypted parcels:* Rejected because it reintroduces the high-friction workflow we eliminated.

---

## 8. Production-Quality Audio Support (Up to 120s & Multi-Format Import)

- **Decision:**
  - Raise canonical audio length ceiling from 30 seconds (`1,440,000` frames at 48 kHz) to **120 seconds (`5,760,000` frames at 48 kHz)** across `crates/audio/src/pcm.rs` (`pub const MAX: usize = 5_760_000`), `crates/package/src/limits.rs`, `apps/workspace-service/src/catalog.ts`, and `marketplace-schema.sql` (dropping/updating old check constraint cleanly only via safe `ALTER TABLE ... DROP CONSTRAINT IF EXISTS` + `ADD CONSTRAINT` without touching row data).
  - Expand `apps/studio/src/catalog/audioConvert.ts` to accept `.wav`, `.flac`, `.aiff`, `.mp3`, `.ogg` (MIME/extension checked, max 128 MiB raw upload), pass already-canonical 48 kHz 16-bit mono PCM WAVs untouched, decode other formats via Web Audio `AudioContext.decodeAudioData` + `OfflineAudioContext` resampling to 48 kHz mono PCM, and compute peak dBFS, integrated RMS/LUFS estimate, and clipping warning (`peak >= -0.3 dBFS`).
  - Allow 24 MiB for a stem POST or one review preview. Stream review requests up to 240 MiB with one private delivery up to 96 MiB. The 42 MiB estimate omitted the stereo master when counting three embedded stems.
- **Rationale:** Supports full 60s and 120s broadcast spots cleanly while keeping WASM memory bounded (~11.5 MiB per stem, ~35 MiB for 3 stems + ~23 MiB stereo master, well within browser WASM limits).
- **Alternatives Considered:**
  1. *Unbounded / 10-minute stems:* Rejected because browser WASM linear memory and private delivery limits require deterministic upper bounds for offline reproducibility.

---

## 9. Additive-Only Production Database Strategy

- **Decision:** All schema changes in `apps/workspace-service/src/marketplace-schema.sql` use strictly additive `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements, preserving every existing row and table in `.env`'s production PostgreSQL database and every object in R2. Automated backend test suites run exclusively against an isolated disposable local PostgreSQL 17 cluster.
- **Rationale:** Enforces the repository's explicit production database rule while enabling clean schema evolution on Heroku Postgres.
