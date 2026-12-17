# Data Model: StemProof Music Marketplace and Production Platform

**Feature:** `specs/marketplace-platform`
**Date:** 2026-12-18

---

## 1. Additive PostgreSQL Schema (`apps/workspace-service/src/marketplace-schema.sql`)

All statements are strictly additive and safe to run against the production PostgreSQL database configured in `.env` without deleting or modifying existing rows.

```sql
-- 1. Extend catalog_stems additively with discovery, preview, and lifecycle columns
ALTER TABLE catalog_stems
  ADD COLUMN IF NOT EXISTS genre text NOT NULL DEFAULT 'Electronic',
  ADD COLUMN IF NOT EXISTS bpm smallint,
  ADD COLUMN IF NOT EXISTS musical_key text,
  ADD COLUMN IF NOT EXISTS energy real,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS preview_object_key text,
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS unlisted_at timestamptz,
  ADD COLUMN IF NOT EXISTS replaces_stem_id uuid REFERENCES catalog_stems(id);

-- Safely widen frames cap from 30s (1,440,000) to 120s (5,760,000) without touching row data
ALTER TABLE catalog_stems DROP CONSTRAINT IF EXISTS catalog_stems_frames_check;
ALTER TABLE catalog_stems ADD CONSTRAINT catalog_stems_frames_check CHECK (frames > 0 AND frames <= 5760000);

ALTER TABLE catalog_stems DROP CONSTRAINT IF EXISTS catalog_stems_bpm_check;
ALTER TABLE catalog_stems ADD CONSTRAINT catalog_stems_bpm_check CHECK (bpm IS NULL OR (bpm >= 40 AND bpm <= 240));

ALTER TABLE catalog_stems DROP CONSTRAINT IF EXISTS catalog_stems_energy_check;
ALTER TABLE catalog_stems ADD CONSTRAINT catalog_stems_energy_check CHECK (energy IS NULL OR (energy >= 0 AND energy <= 1));

CREATE INDEX IF NOT EXISTS catalog_stems_discovery_idx
  ON catalog_stems (checkout_contract, network_id, active, slot, created_at DESC);

CREATE INDEX IF NOT EXISTS catalog_stems_payee_idx
  ON catalog_stems (payee_wallet, created_at DESC);

-- 2. Extend license_orders additively with per-slot payout breakdown for fast Dashboard analytics
ALTER TABLE license_orders
  ADD COLUMN IF NOT EXISTS item_payouts jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 3. Musician public profiles (keyed by Stellar G-address)
CREATE TABLE IF NOT EXISTS musician_profiles (
  wallet text PRIMARY KEY,
  display_name text NOT NULL,
  bio text NOT NULL DEFAULT '',
  genres text[] NOT NULL DEFAULT '{}'::text[],
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Single-use SEP-53 wallet challenges for authenticated write/original-download mutations
CREATE TABLE IF NOT EXISTS action_nonces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet text NOT NULL,
  action text NOT NULL,
  resource_id text NOT NULL,
  nonce text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS action_nonces_expiry_idx ON action_nonces (expires_at);

-- 5. Private client review links, versions, and timestamped comments
CREATE TABLE IF NOT EXISTS review_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_digest text NOT NULL UNIQUE,
  producer_wallet text NOT NULL,
  project_title text NOT NULL,
  campaign_label text NOT NULL,
  deliverable_allowed boolean NOT NULL DEFAULT false,
  order_id text,
  order_digest text,
  tx_hash text,
  brief_json text,
  review_kit_json text,
  deliverable_object_key text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'changes_requested')),
  revoked boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE INDEX IF NOT EXISTS review_links_producer_idx ON review_links (producer_wallet, created_at DESC);

CREATE TABLE IF NOT EXISTS review_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES review_links(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  label text NOT NULL,
  notes text NOT NULL DEFAULT '',
  recipe_hex text NOT NULL,
  preview_object_key text NOT NULL,
  duration_seconds real NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (review_id, version_number)
);

CREATE TABLE IF NOT EXISTS review_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES review_links(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES review_versions(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  timestamp_ms integer NOT NULL CHECK (timestamp_ms >= 0),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS review_comments_review_idx ON review_comments (review_id, created_at ASC);
```

---

## 2. Client-Side IndexedDB Schema (`apps/studio/src/orders/db.ts`)

Upgrade `StudioDB` from version 1 to version 2 additively without losing existing `orders` or `proofs`:

- **Existing Tables (Retained):**
  - `orders`: `&key, profile, [profile+digest], [account+created], created`
  - `proofs`: `[profile+txHash], profile, savedAt`
- **New Version 2 Tables:**
  - `projects`: `&id, updatedAt, active`
    - Fields: `id`, `title`, `clientName`, `campaignName`, `validFrom`, `validUntil`, `recutsAllowed`, `stemIds: [string, string, string]`, `arrangement: Arrangement`, `currentDraft: boolean`, `createdAt`, `updatedAt`.
  - `mixVersions`: `&id, projectId, [projectId+createdAt]`
    - Fields: `id`, `projectId`, `versionNumber`, `label`, `notes`, `stemIds: [string, string, string]`, `arrangement: Arrangement`, `orderKey?: string`, `createdAt`.
  - `favorites`: `&stemId, addedAt`
    - Fields: `stemId`, `addedAt`.
  - `collections`: `&id, updatedAt`
    - Fields: `id`, `name`, `stemIds: string[]`, `createdAt`, `updatedAt`.

---

## 3. Core Entity Relationships & State Transitions

### Stem Listing Lifecycle
`active (true, unlisted_at = null)`
  -> Musician signs `unlist` action -> `unlisted (active = false, unlisted_at = now())`
  -> Musician publishes revised listing (`replaces_stem_id = old_id`) + unlists old -> new listing `active`, old listing `unlisted`
  - **Invariant:** Unlisted stems are excluded from default Marketplace discovery and rejected on new `POST /api/v2/orders` / Soroban checkouts (if client filters active stems), while historical `license_orders` retain full verification and original download eligibility for settled buyers.

### Original Audio Access State
- **Public / Unpaid:** `GET /api/v2/stems/:id/preview` returns `previews/<id>.wav` (band-limited + periodic marker, identical duration/frames). `GET /api/v2/stems/:id/original` returns `403 Forbidden`.
- **Publisher Authenticated:** Valid SEP-53 signature from `payee_wallet` -> streams `catalog/<id>.wav`.
- **Settled Buyer Authenticated:** Valid SEP-53 signature from `payer` + verified `order_id` settled on Soroban `Checkout` contract containing `stem.id` (matching `source_digest` and `grant_signature`) -> streams lossless `catalog/<id>.wav`.

### Client Review Link Lifecycle
- Created by producer (`status = 'pending'`, `revoked = false`, `expires_at > now()`).
- Client posts comments (`review_comments`) and submits decision (`'approved' | 'changes_requested'`, updating `decided_at`).
- Producer revokes (`revoked = true`) or time passes `expires_at` -> `GET /api/v2/reviews/:token` and all sub-routes return `410 Gone` (or `404` for unknown tokens, never leaking existence).

---

## 4. Compatibility Profile & Scoring Model

- **Stored/Confirmed Fields per Stem:** `bpm` (`40..240`), `musicalKey` (canonical notation e.g. `A minor`, `C major`, mapped to Camelot code `1A..12B`), `genre`, `energy` (`0..1`), `frames` (`1..5,760,000`), `allowedFlags` (`0..255`).
- **Required Mix Flags for Active Slot:** Computed from `Arrangement.tracks[slot]` + `recutsAllowed` + `handoff`:
  - `1` (distribute, always required)
  - `2` (source handoff, required for private WAV delivery)
  - `4` (trim, when `from !== 0 || to < frames`)
  - `8` (offset, when `start !== 0`)
  - `16` (gain, when `gain !== 65536`)
  - `32` (mute, when `mute || gain === 0`)
  - `64` (recut, when `recutsAllowed === true`)
- **Compatibility Score (`0..100`):**
  - `tempoScore`: `100` if `bpmDelta <= 2%` (or half/double-time within 2%), decaying linearly to `0` at `>= 25%` delta; neutral `70` if either stem lacks BPM.
  - `keyScore`: Camelot wheel distance (`0` steps = `100`, `1` step or relative major/minor = `92`, `2` steps = `72`, `>= 3` steps = `40`); neutral `70` if either stem lacks key.
  - `legalScore`: `100` if `(requiredFlags & !stem.allowedFlags) === 0`, otherwise `0` (flagged as hard legal conflict).
  - `overall = Math.round(0.30 * tempoScore + 0.25 * keyScore + 0.45 * legalScore)`.
