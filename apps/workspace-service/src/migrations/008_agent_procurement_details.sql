-- Additive migration 008: metadata columns on agent_procurements, ownership on
-- campaign_smart_accounts, and server-side kill-switch pause on smart_account_delegates.

ALTER TABLE campaign_smart_accounts
  ADD COLUMN IF NOT EXISTS owner_wallet text;

ALTER TABLE smart_account_delegates
  ADD COLUMN IF NOT EXISTS paused_at timestamptz;

ALTER TABLE agent_procurements
  ADD COLUMN IF NOT EXISTS stem_id text,
  ADD COLUMN IF NOT EXISTS asset text,
  ADD COLUMN IF NOT EXISTS amount_units text,
  ADD COLUMN IF NOT EXISTS payee text,
  ADD COLUMN IF NOT EXISTS required_rights_mask integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS private_offer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS escalation_reason text CHECK (escalation_reason IS NULL OR escalation_reason IN (
    'private_offer',
    'rights_escalation',
    'rights_mask_mismatch',
    'over_per_order_cap',
    'over_cumulative_cap',
    'delegate_expired',
    'delegate_revoked',
    'delegate_paused',
    'account_inactive'
  )),
  ADD COLUMN IF NOT EXISTS tx_hash text CHECK (tx_hash IS NULL OR length(tx_hash) = 64),
  ADD COLUMN IF NOT EXISTS payload_hash text CHECK (payload_hash IS NULL OR length(payload_hash) = 64),
  ADD COLUMN IF NOT EXISTS settled_at timestamptz,
  ADD COLUMN IF NOT EXISTS challenge_json jsonb,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolution_note text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_procurements_network_tx_hash
  ON agent_procurements (network_id, tx_hash)
  WHERE tx_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_agent_procurements_account_created
  ON agent_procurements (smart_account, created_at desc);
