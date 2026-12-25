-- Additive migration 004: CAP-87 PQ key bindings and multi-asset settlement allowlist.

CREATE TABLE IF NOT EXISTS pq_key_bindings (
  owner_address text NOT NULL,
  network_id text NOT NULL CHECK (length(network_id) = 64),
  deployment_epoch text NOT NULL,
  pq_key_id text NOT NULL CHECK (length(pq_key_id) = 64),
  algorithm text NOT NULL CHECK (algorithm = 'ML-DSA-44'),
  public_key_bytes bytea NOT NULL CHECK (octet_length(public_key_bytes) = 1312),
  wallet_binding_sig text NOT NULL CHECK (length(wallet_binding_sig) = 128),
  pop_sig_bytes bytea NOT NULL CHECK (octet_length(pop_sig_bytes) = 2420),
  registered_on_chain boolean NOT NULL DEFAULT false,
  register_tx_hash text CHECK (register_tx_hash IS NULL OR length(register_tx_hash) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, owner_address, pq_key_id)
);

CREATE TABLE IF NOT EXISTS settlement_assets (
  network_id text NOT NULL CHECK (length(network_id) = 64),
  contract_id text NOT NULL,
  symbol text NOT NULL CHECK (symbol IN ('XLM', 'USDC')),
  asset_kind text NOT NULL CHECK (asset_kind IN ('native', 'sep41_stablecoin', 'erc7984_confidential')),
  decimals smallint NOT NULL,
  allows_fresh_g_creation boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT false,
  PRIMARY KEY (network_id, contract_id)
);
