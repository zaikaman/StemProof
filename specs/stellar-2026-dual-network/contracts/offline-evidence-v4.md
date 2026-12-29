# Offline Evidence & Report Contract: v4

**Date**: 2026-12-25
**Branch**: `main`

Preserves full backward verification of v1/v2/v3 historical fixtures (`stemproof/review/1`) while introducing `stemproof/manifest/4`, `stemproof/policy/2`, and `stemproof/review/2` for the 2026 Stellar Testnet features.

---

## 1. Trust Policy (`stemproof/policy/2`)
Obtain the policy and validator TOML independently of the producer and receipt. The policy establishes trust. Compare its checkout, executable hash and ledger range against deployment evidence before using it. The invocation certificate proves execution at an address. It cannot independently prove the historical executable hash. The public WAV verifier also rejects metadata conflicting with its recorded Testnet epochs. A rotation uses a fresh epoch with a new coverage start. Preserve the previous snapshot for historical receipts.

| Policy field | Enforcement |
| --- | --- |
| `networkPassphrase`, `nativeSac` | Stellar Testnet or public network. Derive the native SAC from the network ID. The trust set and signed order must match that network. |
| `epoch`, `checkout`, `deploymentWasmHash`, `firstLedger`, `lastLedger`, `protocol` | Enroll the deployment and exact protocol. Check the checkout and inclusive ledger interval against the certified execution. Private receipts have no independent epoch string. |
| `validatorFileSha256` | SHA-256 of the exact TOML bytes, including line endings. |
| `allowedAssets` | Public settlement contract IDs. |
| `confidentialAssets` | Separate list of `{ contract, proofSystem }` entries. Use `UltraHonk-ZK` for current deployments. Historical `UltraHonk-non-ZK` receipts require explicit enrollment. Never infer the format from proof length. |
| `zkVerifyingKeys`, `zkVerifyingKeyData` | Parallel lists of SHA-256 hashes and lower-case hex encodings of the 1,088-byte PLONK keys for the nine-input statement. The hash of each key must match its pin. Mode 2 requires a pinned key and a ZK transfer. A new key requires an approved contract build and a matching offline policy. |
| `smartAccounts` | Independent account and grant snapshots. [Passkey enrollment](../../../docs/acceptance/cap71-smart-account.md) requires root key, RP ID hash and exact origin hash. |

`verify-confidential` and `verify-compliance` require `--policy FILE --validators FILE`. For the historical Testnet examples, pair `fixtures/trust/validators.toml` with the corresponding policy below. Studio and the bundled offline example reviewer supply curated Testnet profiles. The underlying verifier accepts the caller’s policy and validator bytes on every call. The product has no Mainnet deployment.

| Receipt | Policy |
| --- | --- |
| `fixtures/confidential/checkout.conf` and `studio.conf` | `fixtures/confidential/policy.json` |
| `fixtures/confidential/zk-studio.conf` | `fixtures/confidential/zk-policy.json` |
| `fixtures/compliance/checkout.stpf` and `studio.stpf` | `fixtures/compliance/policy.json` |
| Unified Testnet checkout | `fixtures/trust/v4-policy.json` |

---

## 2. Manifest (`stemproof/manifest/4`) & Binary Evidence Sections
- JSON manifest stores only compact identifiers (`pqKeyId`, `pqSigSha256`, `payeeMuxId`, `asset`, `settlementMode`, `confidentialCommitmentSha256`, `zkVkHash`, `zkProofSha256`) so JSON stays strictly under `limits::RECORD` (`128 KiB`).
- Raw cryptographic payloads live in bounded tagged binary sections inside WAV RIFF `STPF` chunk and `.stpf` sidecar:
  - `PQKG` (deduplicated ML-DSA-44 keys + wallet binding cert + PoP)
  - `PQSG` (ordered ML-DSA-44 grant & edition signatures)
  - `CONF` (ERC-7984 commitments, UltraHonk proofs, optional scoped view key)
  - `ZKPL` (BN254 PLONK proof + public inputs + `vk_hash`)

---

## 3. Envelope & Settlement Verification Rules
- **Multi-version checkout invocation**: `packages/stellar/src/reconstruct.ts` and `crates/verification/src/envelope.rs` accept v2/v3 `checkout` (3 args, `Settled`) and v4 `checkout_v4` (`SettledV4`, variable args including `inline_pq_keys`, USDC SAC, `payee_mux_id`, confidential/ZK payloads) strictly matching the declared manifest version and epoch.
- **Fee-bump wrapped transactions**: authenticate outer transaction inclusion AND exact inner transaction envelope, inner invocation result, inner signature, events, payer, and fee payer.
- **Time-bound boundary**: align `crates/verification/src/envelope.rs` with Stellar Core's exact equality semantics (`min_time <= close_time <= max_time`, tested at `-1s`, `0s`, `+1s`).
- **Smart-account auth**: verify `SorobanAuthorizedInvocation` + `__check_auth` invocation trace for CAP-0071 delegated checkouts alongside classic Ed25519 `G`-account envelopes.
- **CAP-84 `W`-address**: match exact `payee` contract ID + `u64` mux ID in transfer event verification and surface `payeeMuxId` in reports.
- **Multi-asset**: verify SAC contract ID matches `policy.allowedAssets` and declared order `asset` (no mixed assets).
- **Testnet identity**. Check the network, deployment and ledger interval against independent trust files in the CLI, WASM and SDK. Reject mismatched evidence without relabeling a historical purchase or requesting network access.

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
