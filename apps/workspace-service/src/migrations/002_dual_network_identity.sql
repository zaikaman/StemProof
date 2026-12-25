-- Additive migration 002: dual-network identity, trust snapshots, and SEP-53 v2 challenge columns.
-- No destructive operations; Testnet seed routines remain separate from schema DDL.

CREATE TABLE IF NOT EXISTS environment_identity (
  id smallint PRIMARY KEY CHECK (id = 1),
  deployment_target text NOT NULL CHECK (deployment_target IN ('testnet', 'mainnet')),
  network_id text NOT NULL CHECK (length(network_id) = 64),
  database_label text NOT NULL,
  bucket_label text NOT NULL,
  initialized_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION prevent_environment_identity_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'environment_identity is immutable once initialized';
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'environment_identity_immutable'
      AND tgrelid = 'environment_identity'::regclass
  ) THEN
    CREATE TRIGGER environment_identity_immutable
      BEFORE UPDATE OR DELETE ON environment_identity
      FOR EACH ROW EXECUTE FUNCTION prevent_environment_identity_mutation();
  END IF;
END $$;

-- Additive columns on catalog_stems (all nullable or defaulted for Testnet compatibility).
ALTER TABLE catalog_stems
  ADD COLUMN IF NOT EXISTS network_id text,
  ADD COLUMN IF NOT EXISTS deployment_epoch text,
  ADD COLUMN IF NOT EXISTS settlement_asset text,
  ADD COLUMN IF NOT EXISTS payee_kind text NOT NULL DEFAULT 'classic_g' CHECK (payee_kind IN ('classic_g', 'muxed_w')),
  ADD COLUMN IF NOT EXISTS payee_mux_id text,
  ADD COLUMN IF NOT EXISTS pq_key_id text;

-- Additive columns on license_orders.
ALTER TABLE license_orders
  ADD COLUMN IF NOT EXISTS network_id text,
  ADD COLUMN IF NOT EXISTS deployment_epoch text,
  ADD COLUMN IF NOT EXISTS checkout_contract text,
  ADD COLUMN IF NOT EXISTS settlement_asset text,
  ADD COLUMN IF NOT EXISTS settlement_mode text NOT NULL DEFAULT 'plaintext' CHECK (settlement_mode IN ('plaintext', 'confidential', 'zk_compliant')),
  ADD COLUMN IF NOT EXISTS verification_provenance text NOT NULL DEFAULT 'rpc_provisional' CHECK (verification_provenance IN ('rpc_provisional', 'archive_verified')),
  ADD COLUMN IF NOT EXISTS outer_tx_hash text,
  ADD COLUMN IF NOT EXISTS inner_tx_hash text;

-- Enrolled trust policy snapshots per network and deployment epoch.
-- Named network_trust_snapshots to avoid colliding with the legacy empty
-- trust_snapshots(policy, revision, packet) table on existing Testnet databases.
CREATE TABLE IF NOT EXISTS network_trust_snapshots (
  policy_id text PRIMARY KEY,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  first_ledger integer NOT NULL,
  last_ledger integer NOT NULL CHECK (last_ledger >= first_ledger),
  policy_sha256 text NOT NULL CHECK (length(policy_sha256) = 64),
  validator_sha256 text NOT NULL CHECK (length(validator_sha256) = 64),
  policy_json jsonb NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'overlap', 'retired'))
);

-- Additive SEP-53 v2 challenge scoping columns on action_nonces.
ALTER TABLE action_nonces
  ADD COLUMN IF NOT EXISTS origin text,
  ADD COLUMN IF NOT EXISTS network_id text,
  ADD COLUMN IF NOT EXISTS deployment_epoch text,
  ADD COLUMN IF NOT EXISTS payload_digest text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;
