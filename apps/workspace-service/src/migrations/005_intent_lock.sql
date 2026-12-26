-- Additive replacement coverage for previously migrated databases. Keep
-- provisional RPC observations locked until settlement is verified.
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkout_intents_active_payer_observed
  ON checkout_intents (network_id, payer)
  WHERE state IN ('reserved', 'registered', 'signing', 'signed', 'send_started', 'unknown_outcome', 'rpc_observed');
