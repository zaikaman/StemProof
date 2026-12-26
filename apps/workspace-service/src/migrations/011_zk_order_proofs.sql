-- Migration 009 is checksum-pinned in deployed workspaces.
CREATE TABLE IF NOT EXISTS zk_order_proofs (
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  order_id text NOT NULL CHECK (order_id ~ '^[0-9a-f]{64}$'),
  buyer text NOT NULL,
  vk_hash text NOT NULL CHECK (vk_hash ~ '^[0-9a-f]{64}$'),
  brief_commitment text NOT NULL CHECK (brief_commitment ~ '^[0-9a-f]{64}$'),
  proof_sha256 text NOT NULL CHECK (proof_sha256 ~ '^[0-9a-f]{64}$'),
  object_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, deployment_epoch, order_id)
);
