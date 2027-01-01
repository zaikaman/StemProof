-- Additive migration 015: composite and partial indexes for smart-account,
-- delegate, and agent-pay latency-sensitive queries.

CREATE INDEX IF NOT EXISTS idx_campaign_smart_accounts_network_owner_created
  ON campaign_smart_accounts (network_id, owner_wallet, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_smart_account_delegates_active_pubkey
  ON smart_account_delegates (smart_account, delegate_pubkey)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_agent_procurements_spend
  ON agent_procurements (network_id, smart_account, delegate_id)
  INCLUDE (amount_units)
  WHERE settled_at IS NOT NULL
    OR state IN ('settled', 'verifying', 'approved', 'quarantined');

CREATE INDEX IF NOT EXISTS idx_agent_procurements_challenged
  ON agent_procurements (network_id, smart_account, expires_at DESC)
  WHERE state = 'challenged' AND tx_hash IS NULL;
