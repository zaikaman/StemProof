-- 1. Extend catalog_stems additively with discovery, preview, and lifecycle columns
ALTER TABLE catalog_stems
  ADD COLUMN IF NOT EXISTS genre text NOT NULL DEFAULT 'Electronic',
  ADD COLUMN IF NOT EXISTS bpm smallint,
  ADD COLUMN IF NOT EXISTS musical_key text,
  ADD COLUMN IF NOT EXISTS energy real,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS preview_object_key text,
  ADD COLUMN IF NOT EXISTS preview_sha256 text,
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

ALTER TABLE review_links
  ADD COLUMN IF NOT EXISTS decision_version_id uuid,
  ADD COLUMN IF NOT EXISTS decision_author text,
  ADD COLUMN IF NOT EXISTS decision_note text,
  ADD COLUMN IF NOT EXISTS delivery_version_id uuid,
  ADD COLUMN IF NOT EXISTS delivery_sha256 text,
  ADD COLUMN IF NOT EXISTS pruned_at timestamptz;
ALTER TABLE review_versions ADD COLUMN IF NOT EXISTS preview_sha256 text;
CREATE INDEX IF NOT EXISTS review_expiry_idx ON review_links (expires_at) WHERE pruned_at IS NULL;

-- Track private objects until the link and all versions commit together.
CREATE TABLE IF NOT EXISTS review_uploads (
  id uuid PRIMARY KEY,
  preview_count integer NOT NULL CHECK (preview_count BETWEEN 1 AND 6),
  has_delivery boolean NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 hour',
  upload_token_digest text,
  metadata_json jsonb,
  staged_files jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS review_upload_expiry_idx ON review_uploads (expires_at);

-- A position belongs to an order, never to a v3 catalog listing.
ALTER TABLE catalog_stems ADD COLUMN IF NOT EXISTS channels smallint NOT NULL DEFAULT 1 CHECK (channels IN (1,2));
ALTER TABLE catalog_stems ALTER COLUMN slot DROP NOT NULL;
ALTER TABLE catalog_stems DROP CONSTRAINT IF EXISTS catalog_stems_allowed_flags_check;
ALTER TABLE catalog_stems ADD CONSTRAINT catalog_stems_allowed_flags_check CHECK (
  allowed_flags BETWEEN 0 AND CASE WHEN slot IS NULL THEN 1023 ELSE 255 END
);

CREATE TABLE IF NOT EXISTS review_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES review_links(id) ON DELETE CASCADE,
  version_id uuid REFERENCES review_versions(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('approved','changes_requested')),
  author_name text NOT NULL,
  note text NOT NULL,
  decided_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS review_decision_history ON review_decisions(review_id,id);

ALTER TABLE review_comments
  ADD COLUMN IF NOT EXISTS reply_to uuid REFERENCES review_comments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolved boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS recording_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stem_id uuid NOT NULL REFERENCES catalog_stems(id),
  reporter_wallet text NOT NULL,
  statement text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS recording_report_open
  ON recording_reports(stem_id, reporter_wallet) WHERE reviewed_at IS NULL;
ALTER TABLE review_links ADD COLUMN IF NOT EXISTS last_expired_access timestamptz;

-- Only encrypted workspace data leaves the editor. A revision commits all object references together.
CREATE TABLE IF NOT EXISTS studio_workspaces (
  wallet text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 0,
  envelope text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- A random key is stored separately in the private bucket. Never replace a missing key.
ALTER TABLE studio_workspaces ADD COLUMN IF NOT EXISTS key_id uuid;
CREATE TABLE IF NOT EXISTS studio_sessions (
  digest text PRIMARY KEY,
  wallet text NOT NULL REFERENCES studio_workspaces(wallet),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS studio_sessions_expiry ON studio_sessions(expires_at);
CREATE TABLE IF NOT EXISTS studio_objects (
  id uuid PRIMARY KEY,
  wallet text NOT NULL REFERENCES studio_workspaces(wallet),
  bytes integer NOT NULL CHECK (bytes BETWEEN 29 AND 4194304),
  ready boolean NOT NULL DEFAULT false,
  discard_after timestamptz DEFAULT now() + interval '1 day'
);
CREATE INDEX IF NOT EXISTS studio_objects_owner ON studio_objects(wallet);
CREATE INDEX IF NOT EXISTS studio_objects_expiry ON studio_objects(discard_after);

-- Producer navigation only. These fields never authorize licensed delivery.
ALTER TABLE review_versions
  ADD COLUMN IF NOT EXISTS source_project uuid,
  ADD COLUMN IF NOT EXISTS source_version uuid,
  ADD COLUMN IF NOT EXISTS draft_digest text;

ALTER TABLE review_links ADD COLUMN IF NOT EXISTS preview_allowed boolean NOT NULL DEFAULT false;
ALTER TABLE review_links ADD COLUMN IF NOT EXISTS verified_campaign text;
ALTER TABLE review_decisions ADD COLUMN IF NOT EXISTS request_id uuid;
ALTER TABLE review_decisions ADD COLUMN IF NOT EXISTS receipt jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS decision_request ON review_decisions(review_id,request_id);

ALTER TABLE recording_reports ADD COLUMN IF NOT EXISTS reviewed_by text;
ALTER TABLE recording_reports ADD COLUMN IF NOT EXISTS resolution text;
ALTER TABLE recording_reports ADD COLUMN IF NOT EXISTS internal_note text;
ALTER TABLE review_links ADD COLUMN IF NOT EXISTS edition_digest text;

CREATE TABLE IF NOT EXISTS license_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stem_id uuid NOT NULL REFERENCES catalog_stems(id),
  buyer text NOT NULL,
  request jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','countered','declined','expired')),
  response jsonb,
  grant_signature text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  CHECK ((status IN ('accepted','countered')) = (response IS NOT NULL)),
  CHECK ((status IN ('accepted','countered')) = (grant_signature IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS license_request_pending
 ON license_requests(stem_id,buyer,(request->>'campaignId'),(request->>'recipientId')) WHERE status='pending';
CREATE INDEX IF NOT EXISTS license_request_inbox ON license_requests(stem_id,created_at DESC);

-- Short-lived usage ledger. No prompts, model output or wallet addresses.
create table if not exists supervisor_calls (
  id uuid primary key,
  actor text not null,
  started timestamptz not null default clock_timestamp(),
  running boolean not null default true,
  tokens integer
);
create index if not exists supervisor_time on supervisor_calls(started);

create table if not exists preview_vectors (
  listing uuid not null references catalog_stems(id),
  checksum text not null,
  revision text not null,
  processing text not null,
  embedding real[] not null check (cardinality(embedding)=512),
  primary key(listing,revision,processing)
);

-- Only workspace connections configured for webhooks enqueue events.
-- Destination hashes keep pending events bound to the original endpoint.
CREATE TABLE IF NOT EXISTS webhook_outbox (
  id uuid PRIMARY KEY,
  destination text NOT NULL,
  event jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  due timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhook_pending ON webhook_outbox(destination,due) WHERE attempts < 8;

CREATE OR REPLACE FUNCTION enqueue_webhook() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  destination_hash text := current_setting('stemproof.webhook', true);
  event_id uuid := gen_random_uuid();
  payload jsonb;
BEGIN
  IF nullif(destination_hash, '') IS NULL THEN RETURN NEW; END IF;
  CASE TG_TABLE_NAME
    WHEN 'license_orders' THEN
      payload := jsonb_build_object('orderId',NEW.order_id,'txHash',NEW.tx_hash,
        'ledger',NEW.ledger,'totalStroops',NEW.total_stroops::text);
    WHEN 'review_comments' THEN
      payload := jsonb_build_object('reviewId',NEW.review_id,'versionId',NEW.version_id,'commentId',NEW.id);
    WHEN 'review_decisions' THEN
      payload := jsonb_build_object('reviewId',NEW.review_id,'versionId',NEW.version_id,'status',NEW.status);
  END CASE;
  INSERT INTO webhook_outbox(id,destination,event)
    VALUES(event_id,destination_hash,jsonb_build_object('schema','stemproof/event/1',
      'id',event_id,'type',TG_ARGV[0],'createdAt',now(),'data',payload));
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER payment_confirmed AFTER INSERT ON license_orders
  FOR EACH ROW EXECUTE FUNCTION enqueue_webhook('payment.confirmed');
CREATE OR REPLACE TRIGGER review_commented AFTER INSERT ON review_comments
  FOR EACH ROW EXECUTE FUNCTION enqueue_webhook('review.commented');
CREATE OR REPLACE TRIGGER review_decided AFTER INSERT ON review_decisions
  FOR EACH ROW EXECUTE FUNCTION enqueue_webhook('review.decided');

CREATE UNIQUE INDEX IF NOT EXISTS license_orders_tx_hash_uidx ON license_orders (tx_hash);
