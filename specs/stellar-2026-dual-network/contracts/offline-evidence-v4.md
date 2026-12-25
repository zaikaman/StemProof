# Offline Evidence & Report Contract: v4

**Date**: 2026-12-25
**Branch**: `main`

Preserves full backward verification of v1/v2/v3 historical fixtures (`stemproof/review/1`) while introducing `stemproof/manifest/4`, `stemproof/policy/2`, and `stemproof/review/2` for dual-network and 2026 Stellar features.

---

## 1. Trust Policy (`stemproof/policy/2`)
Supplied independently of WAV and producer service:
- `network`: `'testnet' | 'mainnet'` + `networkId`
- `epoch`, `checkout`, `wasmHash`, `firstLedger`, `lastLedger`
- `validatorsSha256` (matches independent `validators.toml`)
- `allowedAssets`: `[{ contractId, symbol, assetKind, decimals }]`
- `pqPolicy`: `'none' | 'optional_hybrid' | 'required_hybrid'`
- `confidentialTokens`: allowlisted ERC-7984 contract IDs (optional)
- `zkVerifyingKeys`: allowlisted `vk_hash` pins (optional)

*Rule*: a policy applies only to matching network/epoch/interval inputs. A client-supplied policy or WAV cannot establish its own trust.

---

## 2. Manifest (`stemproof/manifest/4`) & Binary Evidence Sections
- JSON manifest stores only compact identifiers (`pqKeyId`, `pqSigSha256`, `payeeMuxId`, `asset`, `settlementMode`, `confidentialCommitmentSha256`, `zkVkHash`, `zkProofSha256`) so JSON stays strictly under `limits::RECORD` (`128 KiB`).
- Raw cryptographic payloads live in bounded tagged binary sections inside WAV RIFF `STPF` chunk and `.stpf` sidecar:
  - `PQKG` (deduplicated ML-DSA-44 keys + wallet binding cert + PoP)
  - `PQSG` (ordered ML-DSA-44 grant & edition signatures)
  - `CONF` (ERC-7984 commitments, UltraHonk proofs, optional scoped view key)
  - `ZKPF` (BN254 Groth16 proof + public inputs + `vk_hash`)

---

## 3. Envelope & Settlement Verification Rules
- **Multi-version checkout invocation**: `packages/stellar/src/reconstruct.ts` and `crates/verification/src/envelope.rs` accept v2/v3 `checkout` (3 args, `Settled`) and v4 `checkout_v4` (`SettledV4`, variable args including `inline_pq_keys`, USDC SAC, `payee_mux_id`, confidential/ZK payloads) strictly matching the declared manifest version and epoch.
- **Fee-bump wrapped transactions**: authenticate outer transaction inclusion AND exact inner transaction envelope, inner invocation result, inner signature, events, payer, and fee payer.
- **Time-bound boundary**: align `crates/verification/src/envelope.rs` with Stellar Core's exact equality semantics (`min_time <= close_time <= max_time`, tested at `-1s`, `0s`, `+1s`).
- **Smart-account auth**: verify `SorobanAuthorizedInvocation` + `__check_auth` invocation trace for CAP-0071 delegated checkouts alongside classic Ed25519 `G`-account envelopes.
- **CAP-84 `W`-address**: match exact `payee` contract ID + `u64` mux ID in transfer event verification and surface `payeeMuxId` in reports.
- **Multi-asset**: verify SAC contract ID matches `policy.allowedAssets` and declared order `asset` (no mixed assets).
- **Expected-network flag**: CLI (`--expected-network testnet|mainnet`, `--mainnet-only`), WASM, and SDK (`expectedNetwork?: 'testnet' | 'mainnet'`) fail closed with `NETWORK_MISMATCH` without rewriting historical findings when a genuine Testnet delivery is submitted to a Mainnet-only gate.

---

## 4. Verification Report (`stemproof/review/2`) & Finding Reason Codes
Preserves existing 4 exit codes (`0 = pass`, `1 = fail`, `2 = unknown`, `3 = execution error`) and adds `context` fields (`network`, `epoch`, `asset`, `settlementMode`, `pqAlgorithm`, `pqKeyIds`, `smartAccount`, `delegateId`, `payeeMuxIds`, `outerTxHash`, `innerTxHash`, `policySha256`).

New finding reason codes:
- `PQ_MATCH` / `PQ_MISMATCH` / `PQ_KEY_UNBOUND` / `PQ_KEY_MISSING`
- `ASSET_MATCH` / `ASSET_MISMATCH` / `ASSET_NOT_ALLOWED`
- `MUXED_PAYEE_MATCH` / `MUXED_PAYEE_MISMATCH`
- `DELEGATION_VALID` / `DELEGATION_EXPIRED` / `DELEGATION_REVOKED` / `DELEGATION_CAP_EXCEEDED`
- `CONFIDENTIAL_MATCH` / `CONFIDENTIAL_MISMATCH` / `VIEW_KEY_MISSING`
- `ZK_PROOF_MATCH` / `ZK_PROOF_INVALID` / `ZK_VK_UNTRUSTED` / `ZK_INPUT_MISMATCH`
- `NETWORK_MISMATCH` / `EPOCH_MISMATCH` / `WRAPPED_TX_VERIFIED`

CLI, browser WASM verifier (`verifier.html`), PDF export, and `@stemproof/verify` SDK MUST return identical `overall` verdicts and reason codes for every test vector.
