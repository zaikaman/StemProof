CREATE TABLE IF NOT EXISTS catalog_stems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot smallint NOT NULL CHECK (slot IN (0, 1, 2)),
  title text NOT NULL,
  artist_name text NOT NULL,
  musician_key text NOT NULL,
  payee_wallet text NOT NULL,
  source_digest text NOT NULL,
  frames integer NOT NULL CHECK (frames > 0 AND frames <= 1440000),
  min_price_stroops numeric(20,0) NOT NULL CHECK (min_price_stroops > 0),
  allowed_flags integer NOT NULL CHECK (allowed_flags >= 0 AND allowed_flags <= 255),
  use_code smallint NOT NULL DEFAULT 1 CHECK (use_code = 1),
  valid_from bigint NOT NULL,
  valid_until bigint NOT NULL CHECK (valid_until > valid_from),
  agreement_text text NOT NULL,
  agreement_digest text NOT NULL,
  grant_signature text NOT NULL UNIQUE,
  network_id text NOT NULL,
  checkout_contract text NOT NULL,
  object_key text NOT NULL UNIQUE,
  seeded boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS license_orders (
  order_id text NOT NULL,
  payer_wallet text NOT NULL,
  order_digest text NOT NULL,
  tx_hash text NOT NULL,
  ledger integer NOT NULL,
  stem_ids uuid[] NOT NULL,
  total_stroops numeric(20,0) NOT NULL,
  campaign_label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (payer_wallet, order_id)
);

