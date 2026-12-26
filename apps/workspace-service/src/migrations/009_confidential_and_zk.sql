-- 006 is the existing asset migration. Never persist an opening or wallet seed.
ALTER TABLE license_requests
  ADD COLUMN IF NOT EXISTS confidential_mode boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pq_key_id text CHECK (pq_key_id ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS pq_sig bytea CHECK (octet_length(pq_sig) = 2420);

CREATE TABLE IF NOT EXISTS confidential_order_metadata (
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  order_id text NOT NULL CHECK (order_id ~ '^[0-9a-f]{64}$'),
  buyer text NOT NULL,
  recipient text NOT NULL,
  token_contract text NOT NULL,
  commitment_sha256 text NOT NULL CHECK (commitment_sha256 = order_id),
  view_key_ciphertext bytea NOT NULL CHECK (octet_length(view_key_ciphertext) = 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, deployment_epoch, order_id, recipient)
);
CREATE TABLE IF NOT EXISTS confidential_view_access (
  network_id text NOT NULL, deployment_epoch text NOT NULL,
  order_id text NOT NULL, recipient text NOT NULL,
  nonce_id uuid PRIMARY KEY, allowed boolean NOT NULL,
  accessed_at timestamptz NOT NULL DEFAULT now()
);
