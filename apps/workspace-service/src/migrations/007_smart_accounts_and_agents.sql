-- Additive migration 007: CAP-0071 campaign smart accounts, delegates, and x402 agent procurements.
-- (Numbered 007 because 005_intent_lock.sql and 006_testnet_assets.sql already exist on this branch.)

CREATE TABLE IF NOT EXISTS campaign_smart_accounts (
  contract_id text PRIMARY KEY,
  network_id text NOT NULL CHECK (length(network_id) = 64),
  campaign_id text NOT NULL,
  owner_passkey_id text NOT NULL,
  root_pubkey_hex text NOT NULL CHECK (length(root_pubkey_hex) = 130),
  asset text NOT NULL,
  budget_cap text NOT NULL,
  max_per_order text NOT NULL DEFAULT '0',
  expires_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'expired', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS smart_account_delegates (
  id uuid PRIMARY KEY,
  smart_account text NOT NULL REFERENCES campaign_smart_accounts(contract_id),
  delegate_pubkey text NOT NULL,
  role text NOT NULL CHECK (role IN ('editor', 'supervisor_agent')),
  max_per_order text NOT NULL,
  budget_cap text NOT NULL,
  required_rights_mask integer NOT NULL DEFAULT 0,
  human_approval_required_for_private boolean NOT NULL DEFAULT true,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_procurements (
  procurement_id uuid PRIMARY KEY,
  network_id text NOT NULL CHECK (length(network_id) = 64),
  smart_account text NOT NULL REFERENCES campaign_smart_accounts(contract_id),
  delegate_id uuid NOT NULL REFERENCES smart_account_delegates(id),
  idempotency_key text NOT NULL,
  challenge_digest text NOT NULL,
  intent_id uuid REFERENCES checkout_intents(intent_id),
  state text NOT NULL CHECK (state IN (
    'challenged', 'awaiting_human', 'settled', 'verifying', 'approved', 'quarantined', 'refused'
  )),
  verification_overall text CHECK (verification_overall IN ('pass', 'fail', 'unknown')),
  verification_report jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_campaign_smart_accounts_network_campaign
  ON campaign_smart_accounts (network_id, campaign_id);

CREATE INDEX IF NOT EXISTS idx_smart_account_delegates_account
  ON smart_account_delegates (smart_account, created_at desc);
