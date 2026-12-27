# Research and technical decisions for StemProof 2026 on Stellar Testnet

**Date**: 2026-12-25
**Branch**: `main`
**Spec**: [spec.md](spec.md)
**Scope**. All deployments, test funding and payments in this release use Stellar Testnet. Retain historical evidence under the original network identity and policy.

---

## 1. Gate A: Crash-Safe Payment Recovery & Pre-Send Durability

- **Decision**. Keep the shared submission coordinator in `apps/studio/src/catalog/submitCheckout.ts` for Testnet arrangement and three-slot checkout. Check collector readiness and register the expected transaction hash before requesting a wallet signature. Preserve the payer lock, fee-bump handling, time-bound checks and settlement-only recovery.
- **Rationale**. Closing the tab after broadcast can leave a settled purchase without a catalog row. With durable capture and the buyer's private inputs, the [Gate A rehearsal](../../docs/acceptance/gate-a-recovery.md) demonstrates how to recover the order without paying again. If either input is missing, preserve the order reference and explain the gap.
- **Alternatives considered**:
  - *Blind retry after timeout*: Rejected — risks double-charging when a transaction actually landed or is still in flight.
  - *Sending signed envelopes to the collector on registration*: Rejected — expands the collector's blast radius and violates least privilege.
  - *Treating fee-bump wrapped transactions as unpaid*: Rejected — a valid wrapped inner payment settles funds atomically; mislabeling it unpaid invites double payment.

---

## 2. Testnet identity and deployment history

- **Decision**. Retain the existing Vercel site at `https://stemproof.vercel.app`, its Heroku API, PostgreSQL database, private R2 storage and receipt collector. Keep tests on disposable data. Verify the configured Testnet identity before migrations, signing, funding, receipt capture and original access.
- **Registry**. Resolve the exact Testnet profile from `packages/stellar/src/identity.ts` and `packages/stellar/src/deployment.ts`. Pin RPC, archive, asset and trust settings per deployment. Bind challenges to the origin, network, deployment, wallet, action, payload, nonce and expiry.
  - Testnet: passphrase `Test SDF Network ; September 2015`, network ID `cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472`, native SAC `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.
- **Rationale**. Testnet has several checkout deployments. Reusing an address does not transfer permissions between orders or epochs. Preserve the history needed for recovery. Refuse unsupported profiles before mutation, with no change of destination or settlement mode.

---

## 3. Protocol 30 CAP-87: Hybrid `Ed25519 + ML-DSA-44` Post-Quantum Grants & Editions

- **Decision**: Adopt a 5-part production architecture for post-quantum security using NIST FIPS 204 **ML-DSA-44** (security category 2: `1,312 B` public key, `2,420 B` signature) paired in a **hybrid `Ed25519 + ML-DSA-44`** scheme on grants, private offers, and commercial editions:
  1. **Hybrid signatures with FIPS 204 context strings**: Keep Ed25519 alongside ML-DSA-44 so security holds if either primitive breaks and classic wallet `WALLET_VERIFIED` payout binding stays intact. Pass domain-separated `context` strings (`<= 255 B`) to `ml_dsa_44_verify`: `StemProof/v4/standing_grant`, `StemProof/v4/private_grant`, `StemProof/v4/edition`, `StemProof/v4/pq_key_pop`.
  2. **Content-addressed on-chain PQ key registry + deduplicated inline fallback**: Add `register_pq_key(owner: Address, pk: BytesN<1312>, pop_sig: BytesN<2420>) -> BytesN<32>` requiring `owner.require_auth()` and reverse ML-DSA-44 proof-of-possession, storing `pk` immutably under `Key::PqKey(owner, sha256(pk))` (rotation registers a new `key_id` without mutating history). Each `StandingItemV4` carries a 32-byte `pq_key_id` and `2,420 B` signature. For unfunded CAP-0073 first-time musicians who cannot submit a prior registration tx, `checkout()` accepts an optional deduplicated side-table `inline_pq_keys: Vec<BytesN<1312>>` referenced by `u8` index, checked against `sha256(pk) == pq_key_id` and bound by a one-time wallet SEP-53 delegation certificate.
  3. **Real FIPS 204 browser signing via WASM**: Compile `ml-dsa = "0.1.3"` (already locked in `Cargo.lock` via `soroban-env-host-30.0.1`) into `crates/wasm` for browser keygen/signing (no JS crypto reimplementation). Encrypt local ML-DSA-44 private keys at rest with Web Crypto AES-256-GCM + PBKDF2-HMAC-SHA256 (310,000 iterations) exportable backup alongside `.sporder`.
  4. **Binary evidence packing for offline verification**: Add `ml-dsa = "0.1.3"` directly to `crates/package` and `crates/verification` so Soroban host, native CLI, browser WASM, and `@stemproof/verify` execute identical FIPS 204 verification. Keep JSON manifests under `limits::RECORD` (`128 KiB`) by storing only 32-byte `pq_key_id` and `sha256(pq_sig)` digests in JSON, placing deduplicated raw `1,312 B` keys and `2,420 B` signatures in bounded binary `PQKG` / `PQSG` sections inside the WAV RIFF `STPF` chunk and `.stpf` sidecar.
  5. **Automated resource-budget gate**: Extend `scripts/checkout-costs.mjs` to assert `1, 2, 3, 4, 8, 16` license budgets for both registry-backed and worst-case all-inline hybrid checkouts against `tx_max_size_bytes` (`132,096 B`), `DEFAULT_CPU_INSN_LIMIT` (`100M` test host / `400M` live), memory (`40 MiB`), and disk-read bytes (`200 KB`).
- **Verified Protocol 30 math** (from `third-party/soroban-env-host-30.0.1/src/budget.rs` and `docs/release/transactions.md`):
  - Per ML-DSA-44 verify: `MlDsa44DecodeVerifyingKey` = `849,110` CPU / `24,656 B` mem; `MlDsa44DecodeSignature` = `37,888` CPU / `4,104 B` mem; `VerifyMlDsa44Sig` = `685,165` CPU const + linear term (`6,103` scaled per msg+ctx byte) / `0 B` mem. Total ~`1.57M` CPU and `28,760 B` mem per signature.
  - 16-license baseline (Ed25519 only): `25.8M` CPU, `23.9 KB` tx size.
  - 16-license hybrid (registry-backed): `~51.0M` CPU (< 51% of 100M test host, < 13% of 400M live), `+460 KB` mem (< 1.2% of 40 MiB), `~62.7 KB` tx size (`23.9 KB + 16 * 2,420 B`, < 48% of `132,096 B`).
  - 16-license hybrid (worst-case 16 distinct unfunded inline musicians): `~51.0M` CPU, `~83.6 KB` tx size (`23.9 KB + 16 * 3,732 B`, < 64% of `132,096 B`).
- **Alternatives considered**:
  - *ML-DSA-87 naive inline*: Rejected — `16 * 7,219 B = 115.5 KB` plus `23.9 KB` base = `~139.4 KB`, exceeding `tx_max_size_bytes` (`132,096 B`).
  - *Hex-encoding ML-DSA-44 keys/sigs inside JSON manifests*: Rejected — `16 * 3,732 * 2 = ~119.4 KB` of hex alone overflows `crates/package/src/limits.rs`'s `RECORD = 128 KiB` cap once metadata is added.
  - *Replacing Ed25519 entirely*: Rejected — browser wallets (Varial/Freighter, xBull, LOBSTR) do not yet sign FIPS 204 natively, and hybrid keeps classic defense-in-depth plus `WALLET_VERIFIED` payout binding.

---

## 4. Multi-Asset Stablecoin Settlement (USDC SAC) & Protocol 30 CAP-84 `W`-Addresses

- **Decision**: Extend contract instance configuration from a single `Key::Native` address to `Key::Native` plus an immutable allowlist `Key::AllowedAsset(Address)` populated in `__constructor` (native XLM SAC and the network-specific reviewed USDC SAC). Require every item in a single `checkout()` invocation to settle in the exact single `asset: Address` argument (no mixed-currency orders). Keep `CAP-0073` fresh-account onboarding checks (`price >= 2 * base_reserve`) strictly for native XLM classic `G`-accounts; refuse preflight for non-existent classic `G`-account recipients when settling in USDC. Extend `PayeeTarget` to accept either classic Ed25519 `G`-accounts (`AddressPayload::AccountIdPublicKeyEd25519`) or Protocol 30 CAP-84 muxed contract `W`-addresses (`MuxedAddress` / `ContractIdHash` + `u64` routing ID) for label/publisher/PRO treasuries, preserving the `u64` mux ID in the order digest, `Settled` event metadata, and offline report. Use the [Testnet USDC and treasury rehearsal](../../docs/acceptance/usdc-cap84.md) to check the asset and full routing ID.
- **Rationale**: Commercial studios budget in USD and routinely pay labels or publishers rather than solo wallets. Single-asset-per-order keeps atomic rollback and accounting exact. Preserving `W`-address mux IDs lets one label/PRO contract route payouts for thousands of tracks without per-artist contract deployment.
- **Alternatives considered**:
  - *Multi-asset orders with DEX path payments*: Rejected — introduces slippage, non-deterministic amounts, and breaks exact offline transfer matching.
  - *Memo-based routing on classic G-accounts*: Rejected — Soroban SAC `transfer()` does not carry classic transaction deposit memos; CAP-84 `W`-addresses solve contract destination multiplexing natively.

---

## 5. Protocol 27 CAP-0071 Delegated Auth & Passkey Smart Accounts

- **Decision**: Add a dedicated Soroban contract package `contracts/smart-account/` implementing custom account authorization (`__check_auth`) with WebAuthn / `secp256r1` passkey root owners (using `soroban-sdk`'s `crypto().secp256r1_verify`) and Protocol 27 CAP-0071 address-bound delegated auth. Each campaign smart account stores: `root_passkey`, `budget_cap` (per asset), `spent`, `expires_at`, `allowed_contracts` (exact checkout contract IDs), and revocable `delegates` keyed by `(delegate_pubkey, campaign_id)` with `nonce` / `max_per_order` bounds preventing cross-account replay. Implement a browser WebAuthn wallet adapter in `packages/stellar/src/smartAccountWallet.ts` that signs assertions into the account's auth entry without exposing any primary key or requiring extensions. Extend `crates/verification/src/envelope.rs` and `settlement.rs` to verify both classic `G`-account Ed25519 envelopes and smart-account `SorobanAuthorizedInvocation` + `__check_auth` proofs offline.
- **Rationale**: Replaces fragile browser-local ephemeral keypairs (`sessionWallet.ts`) for teams and enforces campaign budgets on-chain rather than only in client UI. CAP-0071 address-bound credentials eliminate cross-account delegation replay natively at the protocol layer.
- **Alternatives considered**:
  - *Custodial server-held spending wallets*: Rejected — violates StemProof's non-custodial verification model and introduces server-key compromise risk.
  - *Client-side budget warnings only*: Rejected — cannot prevent a compromised tab or rogue script from draining funds.

---

## 6. AI Agent Payment Rails (`x402` / MPP) for Supervisor

- **Decision**: Add an opt-in HTTP `402 Payment Required` middleware (`apps/workspace-service/src/agentPay.ts`) implementing standardized `x402` / MPP payment challenges and settlement-proof headers for automated stem licensing and paid asset-intake calls. Bind every Supervisor agent session to a CAP-0071 delegated campaign smart account (`US5`) with hard `max_per_order`, cumulative `budget_cap`, `expires_at`, and `required_rights_mask`. After settlement, route every delivered file through `@stemproof/verify` automatically: only exit code `0` (`pass`) enters the approved queue; exit `1` (`fail`) or `2` (`unknown`) quarantines the asset with exact findings. Enforce a hard policy stop requiring explicit human approval whenever a request involves a private negotiated counteroffer, modifies edit rights, or exceeds the delegated cap.
- **Rationale**: Connects StemProof's two existing automation surfaces (`apps/studio/src/supervisor/` and `sdk/intake.mjs`) into a verifiable, bounded procurement loop while keeping legal and commercial rights sign-off strictly human.
- **Alternatives considered**:
  - *Autonomous unrestricted wallet signing inside Supervisor*: Rejected — violates Constitution Principle V (safe handling of value and evidence).
  - *Custom proprietary payment header instead of `x402` / MPP*: Rejected — standard headers interoperate with Stellar's 2026 agent ecosystem tooling.

---

## 7. OpenZeppelin Confidential Tokens (ERC-7984) for Private Negotiated Payouts

- **Decision**: Integrate the [pinned Testnet confidential token implementation](../../docs/acceptance/zk-confidential.md) as an optional settlement mode for **private offers** (`allowed_flags & 1024 != 0`) via `contracts/arrangement/src/confidential.rs`. In confidential mode, `checkout()` executes encrypted confidential transfers (Pedersen commitments on Grumpkin + UltraHonk range/balance validity proofs) so public ledger events never expose negotiated prices or totals, while payer/payee addresses and replay markers remain auditable. Store scoped auditor/client view keys strictly inside authorized delivery packages (`CONF` binary section of `.stpf` and authorized review downloads) — never on-chain and never in public catalog responses. Update `crates/verification` to return `Pass` (`CONFIDENTIAL_MATCH`) when the supplied view key decrypts the exact agreed amount matching the signed private offer, `Unknown` (`VIEW_KEY_MISSING`) when no view key is supplied, and `Fail` (`CONFIDENTIAL_MISMATCH`) when the view key or commitment proof fails.
- **Rationale**: Today, StemProof's private offers hide negotiation prose off-chain, yet the settled payout (`2 + 2 + 7 = 11 XLM` in the Golden Chords rehearsal) remains publicly readable on-chain. ERC-7984 closes that leak without sacrificing atomic settlement or authorized auditability.
- **Alternatives considered**:
  - *Pool-based mixers (hiding sender/receiver graph)*: Rejected — music licensing requires provable payer-to-musician accountability and compliance; ERC-7984 hides *amounts* while preserving identities and view keys.
  - *Keeping prices plaintext on-chain forever*: Rejected — fails commercial confidentiality requirements for agency/brand negotiations.

---

## 8. Protocol 25 "X-Ray" ZK Private Campaign Compliance (`CAP-74` BN254 / `CAP-75` Poseidon)

- **Decision**: Author a compact Groth16 circuit over BN254 using Poseidon hashing (`circuits/private-terms/`, compiled via Circom/Noir toolchain with reproducible pinned build hashes) that proves in zero knowledge:
  1. Knowledge of plaintext private terms `(campaign_id, recipient_id, valid_from, valid_until, negotiated_price, granted_flags, salt)` hashing via Poseidon to the public `terms_commitment`.
  2. `negotiated_price >= musician_min_price` (price floor satisfied).
  3. `(granted_flags & !allowed_flags) == 0` (edit rights respected).
  4. `campaign_id` and `recipient_id` match the public `brief_commitment` (and `use_time` lies inside `[valid_from, valid_until)`).
  Store the verifying key immutably in the contract (`Key::ZkVk(vk_hash)`) and pin `vk_hash` independently inside `stemproof/policy/2`. Verify the Groth16 proof on-chain via Soroban Protocol 25 native BN254 pairing host functions (`env.crypto().bn254().pairing_check(...)`) in `contracts/arrangement/src/zk.rs`, and verify offline in `crates/verification/src/zk.rs` from the binary `ZKPF` evidence section. Bind the proof public inputs to `(network_id, contract_id, order_id, grant_digest, terms_commitment, brief_commitment)` to prevent cross-order proof replay.
- **Rationale**: Lets a brand agency prove licensing compliance to a third-party distributor or auditor *without* disclosing negotiated fees, private contract prose, or confidential brand identity. Using native BN254 + Poseidon host functions keeps on-chain verification cost predictable and well inside Protocol 30 limits.
- **Alternatives considered**:
  - *SHA-256 inside ZK circuits*: Rejected — orders of magnitude more constraints and proving time than Poseidon (`CAP-75`).
  - *Off-chain-only server attestation*: Rejected — violates Constitution Principle III (independent offline verification without trusting the producer's service).

---

## 9. Protocol 28 "Adapter" Governed Fleet Upgrades & Migration (`CAP-85` / `CAP-86`)

- **Decision**: Add an opt-in governed upgrade entrypoint (`contracts/arrangement/src/migrate.rs`) targeting Protocol 28 atomic fleet upgrades (`CAP-85`) and migration-friendly persistent storage (`CAP-86`). Require an explicit multi-party `Key::FleetAdmin` threshold authorization (never a single app server key) and a versioned `schema_version` key in instance storage. Provide an operator dry-run/rehearsal script (`scripts/migrate-fleet.ps1`) that snapshots prior storage, runs the upgrade on a simulation/disposable ledger, asserts zero loss or mutation of historical `Key::Order` markers and `Key::PqKey` entries, and refuses execution if any invariant or hash pin disagrees. Keep older dated `stemproof/policy/*` snapshots immutable so historical offline proofs verify identically against their original epoch.
- **Rationale**: StemProof already operates three distinct Testnet contract epochs (`CB3FU4...`, `CCEHMZ...`, `CC67EH...`) with manual policy tracking. Governed atomic upgrades simplify multi-contract evolution (e.g., checkout + smart-account + ZK verifier) while guaranteeing historical replay protection and rollback clarity.
- **Alternatives considered**:
  - *Single unguarded admin upgrade key*: Rejected — unacceptable single point of compromise for governed Testnet contracts.
  - *Forced breaking redeploys without migration*: Rejected — fragments PQ key registrations and requires musicians to re-register and republish on every bug fix.

---

## 10. Proof Capacity & Externalize Collector Sizing

- **Decision**: Check representative Testnet captures and bounded local fixtures measuring compressed/decoded transaction sets, SCP coverage, archive lag, memory, CPU, and capture timing against all hard limits: `18 MiB` RPC response, `4 MiB` decoded XDR field, `20 MiB` proof & collector output, `60 MiB` evidence (`limits::EVIDENCE`), `128 KiB` JSON record (`limits::RECORD`), `96 MiB` WAV (`limits::WAV`), `240 MiB` review request, `60 s` child timeout, and `256 MiB` Go `exnode` memory cap. Check that archive backlogs do not prevent timely capture.
- **Rationale**. Exercise hybrid signatures, public payments, encrypted transfers and compliance evidence on their supported Testnet profiles. Keep resource measurements separate from historical receipts and report unsupported combinations.
- **Alternatives considered**:
  - *Raising byte limits arbitrarily in the browser*: Rejected — risks OOM crashes on low-end/mobile Chromium viewports and exceeds hosting proxy timeouts.
