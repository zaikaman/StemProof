# Contract Spec: Soroban Checkout v4 & Smart Account Interfaces

**Date**: 2026-12-25
**Branch**: `main`
**Toolchain**: `soroban-sdk = 30.0.0`, `soroban-env-host = 30.0.1`, `ml-dsa = 0.1.3`, target `wasm32v1-none`
Keep existing v2.1 and v3 fixtures available for Testnet replay. Use the enrolled Testnet profile for each v4 checkout. Verify the contract hash, supported assets, settlement modes, ledger range and resource limits before signing. The app and deployment tools enforce Testnet identity.
Preserves existing v2.1 (`contracts/checkout`) and v3 (`contracts/arrangement` historical epochs) untouched for Testnet replay. v4 deploys cleanly under new epochs after audit and cost gates pass.

---

## 1. `contracts/arrangement` v4 Public Functions

### `__constructor(e, native_sac, allowed_assets, confidential_assets, fleet_admin)`
- Verifies `native_sac` is a contract ID and is included in `allowed_assets` (`1..=16` unique contract IDs).
- Verifies `confidential_assets` (`0..=16` unique contract IDs) is disjoint from `allowed_assets`.
- Stores `Key::SchemaVersion = 4`, `Key::Native = native_sac`, each `Key::AllowedAsset(asset)`, each `Key::ConfidentialAsset(token)`, and optional `Key::FleetAdmin` (`Governance(first, second)` for a single 2-of-2 upgradeable contract, `Council(first, second, count)` for a root plus `1..=8` `ExternalRef` members, `Member(owner, index)` for child instances, or `None` for permanent freeze).
- Single frozen ABI (`contracts/arrangement --features v4`, pin `V4_UNIFIED_WASM`); no mutually exclusive v4 constructors or feature splits. No hardcoded network ID check.

### `register_pq_key(e, owner: Address, pk: BytesN<1312>, pop_sig: BytesN<2420>) -> Result<BytesN<32>, Error>`
- Requires `owner.require_auth()`.
- Computes `key_id = sha256(pk)`.
- Verifies ML-DSA-44 proof-of-possession:
  - Message: `sha256("StemProof/v4/pq_key_pop\0" || network_id || contract_id || owner_payload_bytes || key_id)`
  - Context (`<= 255 B`): `b"StemProof/v4/pq_key_pop"`
- Stores `Key::PqKey(owner, key_id) = pk` immutably in persistent storage (idempotent if identical `pk` already exists; never overwrites a different key).
- Emits `PqKeyRegistered { owner, key_id }`.

### `get_pq_key(e, owner: Address, key_id: BytesN<32>) -> Option<BytesN<1312>>`
- Read-only lookup returning registered ML-DSA-44 verifying key.

### `register_zk_vk(e, vk: Bytes) -> Result<BytesN<32>, Error>`
- Requires `Key::FleetAdmin` authorization (`Governance`/`Council`: both 2-of-2 signers; `Member`: root contract owner; fails with `Unauthorized` if `FleetAdmin` is `None`).
- Validates 1088-byte Groth16 BN254 verifying key structure (canonical `Fq` limbs, non-zero `alpha`/`beta`/`gamma`/`delta`, on-curve `G1` points, and host `bn254_multi_pairing_check` on-curve + subgroup verification for `beta`/`gamma`/`delta`). No hardcoded `vk.bin`.
- Stores immutable `Key::ZkVk(sha256(vk))`, emits `ZkVkRegistered { vk_id, size }`, and propagates atomically to every fleet member when invoked on a `Council` root.

### `checkout_v4(e, payer, order_id, items, inline_pq_keys)` (implemented in `v4-pq` epoch `testnet-p30-20261226-v4-pq`, contract `CC7FIAXYYZVUOH4PIXTUW6D7UAJ7PPAHPFAWEAVLFJSUYWCFEIVYPD6K`) and target unified v4 signature:
`checkout_v4(e, payer, order_id, asset, settlement_mode, items, inline_pq_keys, confidential_payload, zk_proof) -> Result<BytesN<32>, Error>`
- Preserves existing v3 `checkout(e, payer, order_id, items)` unchanged for historical replay.
- `payer.require_auth()` (supports classic `G`-account Ed25519 and Protocol 27 `contracts/smart-account` custom `__check_auth`).
- Validates `asset` matches `settlement_mode`:
  - `0 = Plaintext`: `Key::AllowedAsset` (`Native` or `Sep41Stablecoin`), classic `G` or CAP-0071 contract `C` payer
  - `1 = Confidential`: `Key::ConfidentialAsset` (ERC-7984 private offers only, `allowed_flags & 1024 != 0`, classic `G` payer, `zk_proof` must be `None`)
  - `2 = ZkCompliant`: `Key::ConfidentialAsset` with ERC-7984 `confidential_payload` and valid `zk_proof` (classic `G` payer)
- Validates `1 <= items.len() <= 16`, unique `source`, ascending `slot`, `paid_count >= 1`, `total > 0` (checked arithmetic), `valid_from <= ledger_ts < valid_until`, `granted_flags & !allowed_flags == 0`, `use_code == 1`.
- Validates `payee` target:
  - Classic `G`-account (`AddressPayload::AccountIdPublicKeyEd25519`) OR
  - CAP-84 muxed contract `W`-address (`contract_id + mux_id: u64`, preserved in order digest and event).
- Validates **hybrid signatures** on every item:
  1. Classical `ed25519_verify` over v4 standing/private grant digest (wallet SEP-53 wrapper when `musician == payee` or private offer).
  2. Post-quantum `ml_dsa_44_verify` (when `pq_key_id` is non-zero or policy requires hybrid PQ):
     - Resolve `pk` from `Key::PqKey(musician_addr, pq_key_id)` or `inline_pq_keys[item.inline_pq_index]` (asserting `sha256(pk) == item.pq_key_id` and valid `wallet_pq_binding_sig`).
     - Verify `ml_dsa_44_verify(&pk, &pq_digest, &item.pq_sig, ctx)` with `ctx = b"StemProof/v4/standing_grant"` or `b"StemProof/v4/private_grant"`.
- Validates **ZK compliance proof** (when `settlement_mode == 2`):
  - Loads `Key::ZkVk(zk_proof.vk_hash)`.
  - Asserts public inputs match `(network_id, contract_id, order_id, grant_digest, terms_commitment, brief_commitment)`.
  - Runs native Protocol 25 `e.crypto().bn254().pairing_check(...)` over Groth16 proof points.
- Executes atomic settlement (`settle::pay_v4`):
  - Writes immutable `Key::Order(payer, order_id)` marker first (`AlreadySettled` if same digest, `OrderConflict` if different digest).
  - Plaintext: invokes `sac.transfer(payer, payee, price)` for each non-self-owned slot (preserving CAP-84 `W` mux routing ID when present).
  - Confidential: invokes ERC-7984 `confidential_transfer` with Pedersen commitment + UltraHonk proof; emits commitment hash without plaintext amounts.
  - Emits `SettledV4 { order_id, digest, asset, settlement_mode }`.

### `migrate_fleet(e, target_wasm_hash: BytesN<32>, migration_data: Bytes) -> Result<u32, Error>`
- Requires `Key::FleetAdmin` authorization (multi-party governance contract).
- Runs Protocol 28 CAP-85 atomic contract fleet upgrade + CAP-86 persistent-storage check, increments `SchemaVersion`, never modifies `Key::Order` or `Key::PqKey`.

---

## 2. `StandingItemV4` Fields

- Existing fields from v3: `slot: u32`, `musician: BytesN<32>`, `payee: Address`, `source: BytesN<32>`, `min_price: u64`, `allowed_flags: u32`, `use_code: u32`, `valid_from: u64`, `valid_until: u64`, `agreement_digest: BytesN<32>`, `grant_signature: BytesN<64>`, `price: u64`, `granted_flags: u32`, `terms: BytesN<32>`.
- New v4 fields:
  - `payee_mux_id: Option<u64>` (CAP-84 `W`-address routing ID when `payee` is a muxed contract destination)
  - `pq_key_id: Option<BytesN<32>>` (`sha256(ml_dsa_44_pk)`)
  - `inline_pq_index: Option<u32>` (index into deduplicated `inline_pq_keys` for unfunded CAP-0073 musicians)
  - `pq_sig: Option<BytesN<2420>>` (FIPS 204 ML-DSA-44 signature)
  - `wallet_pq_binding_sig: Option<BytesN<64>>` (SEP-53 Ed25519 binding cert when using inline fallback)

---

## 3. Domain Separation Strings (`StemProof/v4/*`)

- `StemProof/v4/standing_grant\0` (SHA-256 preimage & FIPS 204 context)
- `StemProof/v4/private_grant\0` (SHA-256 preimage & FIPS 204 context)
- `StemProof/v4/edition\0` (producer hybrid edition signature & FIPS 204 context)
- `StemProof/v4/pq_key_pop\0` (ML-DSA-44 proof-of-possession & FIPS 204 context)
- `StemProof/v4/order\0` (includes `network_id`, `contract_id`, `asset`, `settlement_mode`, `payer`, `order_id`, all items + `payee_mux_id` + `pq_key_id`)

---

## 4. `Error` Enum Extensions

Retains v2/v3 codes `1..=10` and adds:
- `11 = AssetNotAllowed`
- `12 = InvalidPayeeTarget`
- `13 = PqKeyNotFound`
- `14 = PqKeyMismatch`
- `15 = PqSignatureInvalid`
- `16 = ConfidentialProofInvalid`
- `17 = ZkVkNotFound`
- `18 = ZkProofInvalid`
- `19 = ZkPublicInputMismatch`
- `20 = UpgradeUnauthorized`
- `21 = MigrationInvariantFailed`

---

## 5. `contracts/smart-account` (CAP-0071 Campaign Account)

- `__constructor(e, root_passkey: BytesN<65>, credential_id: Bytes, campaign_id: BytesN<32>, expires_at: u64, allowed_contracts: Vec<Address>, budgets: Vec<(Address, BudgetPolicy)>)`
- `add_delegate(e, delegate_pubkey: BytesN<32>, grant: DelegateGrant)` (requires root passkey auth)
- `revoke_delegate(e, delegate_pubkey: BytesN<32>)` (requires root passkey auth)
- `__check_auth(e, signature_payload: Hash<32>, signatures: AccountSignatures, auth_contexts: Vec<Context>) -> Result<(), SmartAccountError>`
  - Verifies either WebAuthn `secp256r1` passkey assertion OR active CAP-0071 address-bound delegate signature.
  - Enforces: `ledger_ts < expires_at`, every invoked contract is in `allowed_contracts`, cumulative `spent + order_amount <= budget.cap`, `order_amount <= max_per_order`, replay guard `AccountKey::UsedChallenge`, and blocks private-offer flags when `human_approval_required_for_private == true` unless signed by root passkey.
  - Increments `spent` atomically on successful authorization (reverts automatically if checkout rolls back).

---

## 6. Verified Protocol 30 Resource Ceilings (`scripts/checkout-costs.mjs`)

| Profile (16 licenses) | CPU budget check | Memory budget check | Serialized tx size check |
| --- | ---: | ---: | ---: |
| Baseline (16x Ed25519) | 25.8M <= 100M host | < 40 MiB | 23.9 KB <= 132,096 B |
| Hybrid v4 (registry-backed) | ~51.0M <= 100M host (400M live) | +460 KB <= 40 MiB | ~62.7 KB <= 132,096 B |
| Hybrid v4 (16x inline fallback) | ~51.0M <= 100M host (400M live) | +460 KB <= 40 MiB | ~83.6 KB <= 132,096 B |
