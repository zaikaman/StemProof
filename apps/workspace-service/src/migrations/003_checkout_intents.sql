-- Additive migration 003: durable checkout intents and pilot exposure ledger.
-- Enforces at most one unresolved sending reservation per (network_id, payer).

CREATE TABLE IF NOT EXISTS checkout_intents (
  intent_id uuid PRIMARY KEY,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  payer text NOT NULL,
  idempotency_key text NOT NULL,
  order_id text NOT NULL CHECK (length(order_id) = 64),
  order_digest text NOT NULL CHECK (length(order_digest) = 64),
  expected_tx_hash text CHECK (expected_tx_hash IS NULL OR length(expected_tx_hash) = 64),
  outer_tx_hash text CHECK (outer_tx_hash IS NULL OR length(outer_tx_hash) = 64),
  account_sequence text NOT NULL,
  min_time bigint NOT NULL,
  max_time bigint NOT NULL CHECK (max_time > min_time),
  max_fee_stroops bigint NOT NULL CHECK (max_fee_stroops > 0),
  total_amount_units text NOT NULL,
  settlement_asset text NOT NULL,
  ordered_stem_ids jsonb NOT NULL,
  state text NOT NULL CHECK (state IN (
    'quoted', 'reserved', 'registered', 'signing', 'signed',
    'send_started', 'unknown_outcome', 'rpc_observed',
    'verified', 'failed_definitive', 'expired_unpaid', 'conflict'
  )),
  backup_confirmed boolean NOT NULL DEFAULT false,
  receipt_registered_at timestamptz,
  provisional_ledger integer,
  verified_ledger integer,
  actual_fee_stroops bigint,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (network_id, payer, idempotency_key),
  UNIQUE (network_id, deployment_epoch, payer, order_id)
);

-- At most one unresolved sending reservation per (network_id, payer).
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkout_intents_active_payer
  ON checkout_intents (network_id, payer)
  WHERE state IN ('reserved', 'registered', 'signing', 'signed', 'send_started', 'unknown_outcome');

CREATE TABLE IF NOT EXISTS pilot_exposure_ledger (
  id bigserial PRIMARY KEY,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  intent_id uuid NOT NULL REFERENCES checkout_intents(intent_id),
  payer text NOT NULL,
  asset text NOT NULL,
  reserved_amount text NOT NULL,
  day_utc date NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'settled', 'released')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pilot_exposure_ledger_day
  ON pilot_exposure_ledger (network_id, day_utc, status);
