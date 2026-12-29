# Data model for StemProof 2026 on Stellar Testnet

**Date**: 2026-12-25
**Branch**: `main`
**Spec**: [spec.md](spec.md)
**Contracts**: [checkout-v4.md](contracts/checkout-v4.md), [dual-network-api.md](contracts/dual-network-api.md), [offline-evidence-v4.md](contracts/offline-evidence-v4.md)

Keep schema changes additive and demo seeding separate. All test runs use disposable storage. Preserve existing Testnet data and historical migration files.

---

## 1. Soroban Contract Storage Schema

### 1.1 `contracts/arrangement` (v4 Checkout)

Instance storage (upgraded atomically via CAP-85/86):
- `Key::SchemaVersion` -> `u32` (4 for v4)
- `Key::Native` -> `Address` (derived network native XLM SAC, verified in `__constructor`)
- `Key::AllowedAsset(Address)` -> `AssetConfig { asset_kind: u8 (0=Native, 1=Sep41Stablecoin, 2=Erc7984Confidential), decimals: u8, active: bool }`
- `Key::ZkVk(BytesN<32>)` -> `VerifyingKeyData` (BN254 PLONK VK bytes, immutable once registered)
- `Key::FleetAdmin` -> `Option<Address>` (multi-sig/governance contract; `None` freezes upgrades permanently)

Persistent storage (immutable history, never deleted by migration):
- `Key::Order(Address, BytesN<32>)` -> `Marker { digest: BytesN<32>, ledger: u32, asset: Address, mode: u8 (0=Plaintext, 1=Confidential, 2=ZkCompliant) }`
- `Key::PqKey(Address, BytesN<32>)` -> `BytesN<1312>` (FIPS 204 ML-DSA-44 public key, keyed by `(owner, sha256(pk))`, written once after proof-of-possession check; rotation creates a new entry under the new `sha256(pk)`)

### 1.2 `contracts/smart-account` (CAP-0071 Campaign Smart Account)

Instance storage:
- `AccountKey::RootPasskey` -> `BytesN<65>` (uncompressed `secp256r1` WebAuthn public key)
- `AccountKey::CredentialId` -> `Bytes` (WebAuthn credential ID, max 256 bytes)
- `AccountKey::CampaignId` -> `BytesN<32>`
- `AccountKey::ExpiresAt` -> `u64` (UTC seconds, exclusive)
- `AccountKey::AllowedContract(Address)` -> `bool`
- `AccountKey::Budget(Address)` -> `BudgetPolicy { cap: i128, spent: i128, max_per_order: i128 }`

Persistent storage:
- `AccountKey::Delegate(BytesN<32>)` -> `DelegateGrant { active: bool, role: u8 (0=Editor, 1=SupervisorAgent), max_per_order: i128, spent: i128, cap: i128, expires_at: u64, required_rights_mask: u32, nonce: u64, human_approval_required_for_private: bool }`
- `AccountKey::UsedChallenge(BytesN<32>)` -> `bool` (replay guard per CAP-0071 credential hash)

---

## 2. Additive PostgreSQL 17 Migrations (`apps/workspace-service/src/migrations/`)

The SQL below illustrates the Testnet records used by the app. The [migration files](../../apps/workspace-service/src/migrations/) are authoritative. Check the stored identity before mutation and reject any target other than Testnet. Do not rewrite existing migrations.

### `002_dual_network_identity.sql`
Use the immutable `environment_identity` row with `deployment_target = 'testnet'`. Match the Testnet network ID, database label and bucket label to the configured deployment. Preserve the initialization timestamp.

```sql

-- Additive columns on existing tables (all nullable or defaulted for Testnet compatibility)
ALTER TABLE catalog_stems
  ADD COLUMN IF NOT EXISTS network_id text,
  ADD COLUMN IF NOT EXISTS deployment_epoch text,
  ADD COLUMN IF NOT EXISTS settlement_asset text,
  ADD COLUMN IF NOT EXISTS payee_kind text NOT NULL DEFAULT 'classic_g' CHECK (payee_kind IN ('classic_g', 'muxed_w')),
  ADD COLUMN IF NOT EXISTS payee_mux_id text,
  ADD COLUMN IF NOT EXISTS pq_key_id text;

ALTER TABLE license_orders
  ADD COLUMN IF NOT EXISTS network_id text,
  ADD COLUMN IF NOT EXISTS deployment_epoch text,
  ADD COLUMN IF NOT EXISTS checkout_contract text,
  ADD COLUMN IF NOT EXISTS settlement_asset text,
  ADD COLUMN IF NOT EXISTS settlement_mode text NOT NULL DEFAULT 'plaintext' CHECK (settlement_mode IN ('plaintext', 'confidential', 'zk_compliant')),
  ADD COLUMN IF NOT EXISTS verification_provenance text NOT NULL DEFAULT 'rpc_provisional' CHECK (verification_provenance IN ('rpc_provisional', 'archive_verified')),
  ADD COLUMN IF NOT EXISTS outer_tx_hash text,
  ADD COLUMN IF NOT EXISTS inner_tx_hash text;

-- Named network_trust_snapshots to avoid colliding with the legacy empty trust_snapshots(policy, revision, packet) table.
CREATE TABLE IF NOT EXISTS network_trust_snapshots (
  policy_id text PRIMARY KEY,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  first_ledger integer NOT NULL,
  last_ledger integer NOT NULL CHECK (last_ledger >= first_ledger),
  policy_sha256 text NOT NULL CHECK (length(policy_sha256) = 64),
  validator_sha256 text NOT NULL CHECK (length(validator_sha256) = 64),
  policy_json jsonb NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'overlap', 'retired'))
);
```

### `003_checkout_intents.sql`
```sql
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

-- Effective lock including 005_intent_lock.sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkout_intents_active_payer_observed
  ON checkout_intents (network_id, payer)
  WHERE state IN ('reserved', 'registered', 'signing', 'signed', 'send_started', 'unknown_outcome', 'rpc_observed');
```

### `004_pq_keys_and_assets.sql`
```sql
CREATE TABLE IF NOT EXISTS pq_key_bindings (
  owner_address text NOT NULL,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  pq_key_id text NOT NULL CHECK (length(pq_key_id) = 64),
  algorithm text NOT NULL CHECK (algorithm = 'ML-DSA-44'),
  public_key_bytes bytea NOT NULL CHECK (octet_length(public_key_bytes) = 1312),
  wallet_binding_sig text NOT NULL,
  pop_sig_bytes bytea NOT NULL CHECK (octet_length(pop_sig_bytes) = 2420),
  registered_on_chain boolean NOT NULL DEFAULT false,
  register_tx_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, owner_address, pq_key_id)
);

CREATE TABLE IF NOT EXISTS settlement_assets (
  network_id text NOT NULL,
  contract_id text NOT NULL,
  symbol text NOT NULL CHECK (symbol IN ('XLM', 'USDC')),
  asset_kind text NOT NULL CHECK (asset_kind IN ('native', 'sep41_stablecoin', 'erc7984_confidential')),
  decimals smallint NOT NULL,
  allows_fresh_g_creation boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT false,
  PRIMARY KEY (network_id, contract_id)
);
```

### `007_smart_accounts_and_agents.sql` and `008_agent_procurement_details.sql`
```sql
CREATE TABLE IF NOT EXISTS campaign_smart_accounts (
  contract_id text PRIMARY KEY,
  network_id text NOT NULL,
  campaign_id text NOT NULL,
  owner_passkey_id text NOT NULL,
  root_pubkey_hex text NOT NULL CHECK (length(root_pubkey_hex) = 130),
  asset text NOT NULL,
  budget_cap text NOT NULL,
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
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_procurements (
  procurement_id uuid PRIMARY KEY,
  network_id text NOT NULL,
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
```

### `009_confidential_and_zk.sql` through `011_zk_order_proofs.sql`
```sql
CREATE TABLE IF NOT EXISTS confidential_order_metadata (
  order_id text NOT NULL,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  token_contract text NOT NULL,
  commitment_sha256 text NOT NULL CHECK (length(commitment_sha256) = 64),
  view_key_ciphertext_ref text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, deployment_epoch, order_id)
);

CREATE TABLE IF NOT EXISTS zk_order_proofs (
  order_id text NOT NULL,
  network_id text NOT NULL,
  deployment_epoch text NOT NULL,
  vk_hash text NOT NULL CHECK (length(vk_hash) = 64),
  terms_commitment text NOT NULL CHECK (length(terms_commitment) = 64),
  brief_commitment text NOT NULL CHECK (length(brief_commitment) = 64),
  proof_r2_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (network_id, deployment_epoch, order_id)
);
```

### Versioned Off-Chain Auth Challenges (`action_nonces`)
Additive columns on existing `action_nonces`:
- `origin text`, `network_id text`, `deployment_epoch text`, `payload_digest text`, `expires_at timestamptz` (single-use atomic `UPDATE ... SET used_at = now() WHERE nonce_id = $1 AND used_at IS NULL AND expires_at > now() ...`).

---

## 3. Browser IndexedDB schema

Preserve existing Testnet databases (`stemproof-standing`, `stemproof-multitrack`, `stemproof-arrangement`, `stemproof-campaigns`) on `https://stemproof.vercel.app`.

- Validate the Testnet identity, account and deployment before restoring scoped records. Reject foreign backups without modifying drafts, signing or redirecting. Preserve supported historical records.
- New object stores:
  - `pqKeys`: `{ keyId, owner, networkId, algorithm: 'ML-DSA-44', publicKey: Uint8Array(1312), wrappedPrivateKey: ArrayBuffer, salt: Uint8Array, iv: Uint8Array, walletBindingSig: string, registeredOnChain: boolean }` (private key wrapped via AES-256-GCM + PBKDF2-HMAC-SHA256 310,000 iterations).
  - `smartAccounts`: `{ contractId, networkId, campaignId, credentialId, rootPubkeyHex, budgetCap, expiresAt, delegates[] }`.
  - `agentSessions`: `{ sessionId, networkId, smartAccount, delegateId, maxPerOrder, remainingCap, expiresAt, active }`.

---

## 4. Binary Evidence Format Extensions (`crates/package`)

To keep JSON manifests well under `limits::RECORD` (`128 KiB`), large cryptographic payloads live in tagged, length-prefixed, CRC/SHA-256-checked binary sub-sections inside the WAV RIFF `STPF` chunk and `.stpf` sidecar:

| Tag (4 B) | Contents | Bounds |
| --- | --- | --- |
| `PQKG` | Deduplicated table of `(pq_key_id[32], owner[32], alg_id=1u8, pubkey[1312], wallet_binding_sig[64], pop_sig[2420])` | Max 16 entries (or +1 for producer edition key) = ~65 KiB |
| `PQSG` | Ordered `(kind u8, slot_or_edition u8, pq_key_index u8, context_id u8, sig[2420])` | Max 17 entries = ~41 KiB |
| `CONF` | ERC-7984 encrypted transfer commitments, UltraHonk proof bytes, and optional scoped auditor view-key record (present only in authorized delivery) | Max 2 MiB |
| `ZKPL` | Key hash, network/checkout/order/grant context, nine public signals in [manifest order](../../circuits/private-terms/plonk/manifest.json) and a 768-byte BN254 PLONK proof | Exactly 1,220 bytes |

Total overhead for a full 16-stem hybrid PQ + confidential + ZK package stays `< 2.5 MiB`, well within `limits::EVIDENCE` (`60 MiB`), `limits::PROOF` (`20 MiB`), and `limits::WAV` (`96 MiB`).

---

## 5. Monotonic State Machines

### 5.1 Checkout Intent & Payment Recovery (`US1` / `US2`)
`quoted` -> `reserved` -> `registered` -> `signing` -> `signed` -> `send_started` -> (`rpc_observed` | `unknown_outcome`) -> (`verified` | `failed_definitive` | `expired_unpaid` | `conflict`).
- Only `quoted`, `reserved` (unsigned), and `registered` (provably unsigned after timeout) may cancel to `failed_definitive`.
- `signing`, `signed`, `send_started`, `rpc_observed` and `unknown_outcome` NEVER release the payer lock on a wall-clock timeout alone; they require conclusive marker/ledger proof or operator reconciliation.
- Reaching `verified` releases the payment lock even if original download or edition signing is still pending.

### 5.2 Post-Quantum Key Lifecycle (`US3`)
`generated_local` -> `wallet_bound` -> (`inline_eligible` | `registered_on_chain`) -> `rotated` (old key remains immutable for historical verification; new stems use the new `pq_key_id`).

### 5.3 Smart-Account Delegation Lifecycle (`US5`)
`created` -> `active` -> (`exhausted` | `expired` | `revoked`). Terminal states reject all further `__check_auth` calls immediately while preserving prior settled proofs.

### 5.4 Agent Procurement Lifecycle (`US6`)
`challenged` -> (`awaiting_human` | `refused` | `settled`) -> `verifying` -> (`approved` | `quarantined`). Only `approved` (offline verifier exit 0) enters the deliverable queue.
