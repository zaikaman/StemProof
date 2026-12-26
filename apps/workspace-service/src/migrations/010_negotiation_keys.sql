CREATE TABLE IF NOT EXISTS negotiation_keys (
  network_id text NOT NULL,
  checkout text NOT NULL,
  wallet text NOT NULL,
  public_point text NOT NULL CHECK (public_point ~ '^04[0-9a-f]{128}$'),
  binding text NOT NULL CHECK (binding ~ '^[0-9a-f]{128}$'),
  PRIMARY KEY (network_id, checkout, wallet)
);
