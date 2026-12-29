# API contract for Stellar Testnet

**Date**: 2026-12-25
**Branch**: `main`

Run the workspace only on Testnet. Validate network identity at startup and resolve each request against an enrolled Testnet epoch. Refuse foreign networks or unknown profiles (`403 NETWORK_MISMATCH` or `EPOCH_NOT_ENROLLED`) before accessing stored orders or audio.

---

## 1. Environment Capabilities (`GET /api/v2/capabilities`, aliased at `/api/v3/capabilities`)
Response (update from existing `public, max-age=300` to `Cache-Control: no-store`):
- `network`: `'testnet'`
- `networkId`: 64-hex string
- `origin`: exact configured HTTPS origin
- `activeEpoch`: string | null
- `recoveryEpochs`: string[]
- `checkoutContract`, `nativeSac`, `wasmHash`: pinned strings
- `allowedAssets`: `{ contractId, symbol, assetKind, decimals, allowsFreshGCreation }[]`
- `features`: `{ pqHybrid, usdcSettlement, muxedWPayees, smartAccounts, agentX402, confidentialOffers, zkCompliance, fleetUpgrade }` (booleans per environment)
- `readiness`: `{ read: boolean, publish: boolean, checkout: boolean, recovery: boolean }`
- `policyFingerprint`: `{ policyId, policySha256, validatorSha256, firstLedger, lastLedger }`
- `feePolicy`: `{ maxInclusionFeeStroops, maxResourceFeeStroops, maxCombinedFeeStroops, maxOrderTotalByAsset }`
- `limits`: byte caps aligned to `packages/protocolLimits.ts`

*Trust rule*: capabilities may disable operations. They can never enroll a contract, override the pinned release registry or grant spending or upgrade authority.

Report all eight feature flags for the selected Testnet profile. Enable only the features supported by that profile and its pinned dependencies. A recovery-only profile may verify historical purchases but cannot accept new ones. Never change the asset or settlement mode to handle a missing capability.

---

## 2. Scoped SEP-53 v2 Challenges (`POST /api/v2/auth/nonce`)
Request: `{ wallet, action, resourceId, payloadDigest, deploymentEpoch? }`
Response: `{ nonceId, nonce, expiresAt, challengeText }`

Canonical `challengeText` (UTF-8, LF-separated):
```text
StemProof: authorize v2
origin=<WORKSPACE_ORIGIN>
network=<network_id_hex>
epoch=<deployment_epoch>
wallet=<G_address_or_C_smart_account>
action=<action>
resource=<resource_id>
payload=<sha256_hex>
nonceId=<uuid>
nonce=<random_hex>
expiresAt=<iso_utc>
```
- Consumed atomically exactly once inside SQL transaction.
- All signature-bearing buyer original/list requests move out of URL query strings into bounded `POST` bodies or `Authorization` headers.

---

## 3. Durable Pre-Send Registration & Checkout Intents

### `PUT /v1/receipts/{profile}/{hash}` (receipt collector, idempotent)
- Validates `{profile}` belongs to this environment's local allowlist and `{hash}` is 64 lowercase hex.
- Never accepts signed envelopes, audio, drafts, or private agreements.
- Duplicate PUT preserves existing capture, lease, and completed bundle.
- Returns `200`/`201` `{ profile, hash, status, collectorReady, retentionDeadline }`.

### `POST /api/v3/intents` (authenticated buyer)
- Creates/reads idempotent intent keyed by `(network_id, payer, idempotency_key)`.
- Enforce the active-payer lock across Testnet deployments until reconciliation. Apply delegation limits per asset.
- Transitions monotonically: `quoted -> reserved -> registered -> signing -> signed -> send_started -> rpc_observed | unknown_outcome -> verified | failed_definitive | expired_unpaid | conflict`.

### `POST /api/v2/orders/recover` (existing; aliased at `/api/v3/history/orders/recover`, bounded multipart proof import)
- Implemented in `apps/workspace-service/src/catalog.ts`, accepting multipart `metadata` (256 KiB cap) + `proof` (`limits.proof`, 20 MiB cap), keeping 20 MiB proofs off the 4 MiB JSON `/api/v2/orders` route.
- Re-verifies settlement proof server-side against operator-enrolled trust snapshot before materializing a missing catalog order row. (Extend to also accept a hosted receipt bundle reference `{ profile, hash }` and authenticate against enrolled `trust_snapshots` once added.)

---

## 4. Post-Quantum Key Bindings (`US3`)
- `POST /api/v4/pq-keys` (authenticated SEP-53 v2): registers `(owner, pq_key_id, public_key_b64, wallet_binding_sig, pop_sig_b64, register_tx_hash?)` after verifying both Ed25519 wallet binding cert and ML-DSA-44 proof-of-possession server-side. Use the separately enrolled PQ registry for key operations. New Studio payments must use the [current checkout](../../../docs/release/deployments.md).
- `PATCH /api/v4/pq-keys/:pqKeyId/registration` (or idempotent `POST` upsert after on-chain `register_pq_key` confirmation): verifies on-chain `get_pq_key` readback / tx confirmation before flipping `registered_on_chain = true`.
- `GET /api/v4/pq-keys/:owner`: returns active/historical `pq_key_id` list and `registeredOnChain` status.

---

## 5. Passkey Smart Accounts & Delegations (`US5`)
- `POST /api/v4/smart-accounts`: registers deployed campaign smart-account metadata (`contractId`, `campaignId`, `rootPubkeyHex`, `budgetCap`, `expiresAt`).
- `POST /api/v4/smart-accounts/:id/delegates`: stores revocable delegate grant metadata verified against on-chain state.
- `POST /api/v4/smart-accounts/:id/delegates/:delegateId/revoke`: marks revocation once on-chain tx confirms.

---

## 6. AI Agent Procurement (`x402` / MPP) (`US6`)
- Protected stem procurement endpoint returns HTTP `402 Payment Required` with headers:
  - `X-Payment-Protocol: x402-stellar/1` (and MPP compatibility header)
  - `X-Payment-Challenge`: canonical JSON `{ networkId, epoch, checkout, asset, amountUnits, payee, requiredRightsMask, orderDigest, expiresAt, idempotencyKey }`
- Agent retries with `X-Payment-Proof: <base64 settlement ref { txHash, profile, orderId }>`.
- Server checks settlement + runs `@stemproof/verify` intake gate:
  - `overall === 'pass'` (exit 0) -> `200 OK` approved deliverable.
  - `overall === 'fail' | 'unknown'` (exit 1/2) -> `422` quarantined with full `stemproof/review/2` findings.
- Any request with `privateOffer === true`, rights escalation, or amount exceeding delegate cap returns `409 HUMAN_APPROVAL_REQUIRED` (zero payment attempted).

---

## 7. Confidential View Keys & ZK Proofs (`US7` / `US8`, Testnet only)

Allow confidential transfers and ZK compliance only on Testnet profiles with the matching token, verifier and policy. Mode 2 also requires the enrolled compliance key. Refuse an unsupported mode before creating an intent. Never fall back to a public payment.

- `POST /api/v4/deliveries/:orderId/view-key` (authenticated authorized buyer/auditor only): returns encrypted view-key bundle bound to order and recipient session. Never returned on public endpoints.
- `POST /api/v4/orders/:orderId/zk-proof`: attaches verified BN254 PLONK proof metadata and stores proof bytes in private R2 (`zk/<orderId>.bin`).

---

## 8. Webhooks (`stemproof/event/1`, planned v2 fields)
Currently implemented in `apps/workspace-service/src/marketplace-schema.sql` and validated by `sdk/receiver.mjs` as `stemproof/event/1` (`payment.confirmed`, `review.commented`, `review.decided`). The proposed `stemproof/event/2` extension below adds immutable fields signed with HMAC-SHA256 over timestamp + raw body (not yet emitted by the SQL trigger):
- `network`: `'testnet'`
- `epoch`: exact deployment epoch
- `asset`: `{ contractId, symbol }`
- `settlementMode`: `'plaintext' | 'confidential' | 'zk_compliant'`
- `pqVerified`: boolean
- `provenance`: `'archive_verified'` for confirmed Testnet payments. Historical demo replay emits no payment events.
