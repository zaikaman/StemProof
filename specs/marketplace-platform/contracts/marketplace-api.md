# Contract: Marketplace, Musician Dashboard, Protected Originals & Client Review API

**Base Path:** `/api/v2` (proxied from Vercel frontend to Heroku `workspace-service`)
**Content Types:** `application/json` (metadata/auth), `multipart/form-data` (audio uploads), `audio/wav` (audio streams), `application/octet-stream` (review deliverables)

The service also exposes arrangement-profile aliases under `/api/v3` and a separate optional Supervisor under `/api/v3/supervisor`. The route inventory below is supplemented by current permission, report and sync routes near the end of this contract. For mounted paths and implementation details, see the [workspace router](../../../apps/workspace-service/src/workspace.ts), [catalog](../../../apps/workspace-service/src/catalog.ts), [permissions](../../../apps/workspace-service/src/permissions.ts), [reviews](../../../apps/workspace-service/src/reviews.ts) and [sync](../../../apps/workspace-service/src/studioSync.ts). The API shape in this file is a product contract; implementation source is authoritative where a field or route has changed.

---

## 1. Public & Discovery Endpoints

### `GET /api/v2/capabilities`
Returns `{ network, profile, checkout, nativeSac, deploymentWasmHash, firstLedger, validatorsSha256, maxDurationSeconds: 120, catalogReady: true }`.

### `GET /api/v2/trust`
Returns `{ policy, validators }` (`stemproof/policy/2` JSON + `validators.toml`).

### `GET /api/v2/stems`
Query parameters (all optional):
- `slot`: `0 | 1 | 2`
- `genre`: string (case-insensitive exact match)
- `bpmMin`, `bpmMax`: integer `40..240`
- `key`: string (canonical or Camelot key, e.g. `A minor` or `8A`)
- `priceMax`: integer stroops ceiling
- `flags`: integer bitmask of required permissions (`(allowed_flags & flags) == flags`)
- `payee`: Stellar G-address filter
- `q`: text search matching `title`, `artist_name`, or `tags`
- `includeInactive`: `'1'` (only when accompanied by `payee` filter for Dashboard views; default `'0'`)

Response `200`: Array of `Stem` objects:
```json
{
  "id": "uuid",
  "title": "Warm Sub",
  "artistName": "James",
  "genre": "Electronic",
  "bpm": 120,
  "musicalKey": "A minor",
  "energy": 0.72,
  "tags": ["sub", "analog"],
  "seeded": true,
  "active": true,
  "frames": 720000,
  "durationSeconds": 15.0,
  "agreement": "verbatim UTF-8 agreement",
  "grantSignature": "128-char hex",
  "replacesStemId": null,
  "createdAt": "2026-12-18T00:00:00.000Z",
  "grant": {
    "networkId": "...",
    "checkout": "C...",
    "nativeSac": "C...",
    "slot": 1,
    "musician": "64-char hex",
    "payee": "G...",
    "source": "64-char hex",
    "minPrice": "30000000",
    "allowedFlags": 127,
    "useCode": 1,
    "validFrom": "1766000000",
    "validUntil": "1797536000",
    "agreementDigest": "64-char hex"
  }
}
```

### `GET /api/v2/stems/:id/preview`
- **Access:** Public (`Cache-Control: public, max-age=31536000, immutable`, `ETag`).
- **Behavior:** Streams `previews/<id>.wav` (band-limited 8 kHz + periodic watermarked audition WAV matching exact frame count of original). Never exposes raw unwatermarked studio lossless original.

### `GET /api/v2/stems/:id/audio`
- Deprecated compatibility alias pointing directly to `/api/v2/stems/:id/preview` (or removed once frontend uses `/preview` and `/original` explicitly) so unauthenticated callers never receive lossless originals.

### `GET /api/v2/musicians/:wallet`
- **Access:** Public.
- **Response `200`:** `{ profile: { wallet, displayName, bio, genres, updatedAt }, stems: Stem[], stats: { activeCount, totalSalesCount } }`.

---

## 2. Wallet-Authenticated Challenge & Protected Original Endpoints

### `POST /api/v2/auth/nonce`
- **Request:** `{ wallet: "G...", action, resourceId: string }`. The current action enum is `license_request`, `license_inbox`, `license_reply`, `list_reports`, `review_reports`, `close_report`, `report_recording`, `unlist_stem`, `update_profile`, `download_original`, `create_review`, `list_reviews`, `sync_workspace`, or `revoke_review`.
- **Response `200`:** `{ nonceId: "uuid", nonce: "hex", message: "Stellar Signed Message:\nStemProof: authorize <action>\n<wallet>\n<resourceId>\n<nonce>", expiresAt: "ISO-8601" }`
- Single-use, 5-minute TTL, consumed atomically via `UPDATE action_nonces SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()`.
- **Verification:** Caller signs `nonceChallenge` via Stellar SEP-53 (`wallet.signMessage` / `signApproval`) and submits `{ nonceId, signature }` (128-char hex). Backend verifies Ed25519 signature against `wallet`'s raw public key using Stellar's SEP-53 prefix hash.

### `POST /api/v2/stems`
- **Body limit:** `24 MiB` multipart (`audio` WAV file up to 120s / 11.52 MiB PCM + `metadata` JSON).
- **Metadata adds:** `genre`, `bpm` (optional `40..240`), `musicalKey` (optional), `energy` (optional `0..1`), `tags` (max 8 short tags), `replacesStemId` (optional UUID owned by same `payee`).
- **Behavior:**
  1. Validates canonical 48 kHz 16-bit mono PCM WAV (`frames <= 5,760,000`) and `StandingGrant` signature.
  2. Stores lossless original under `catalog/<id>.wav`.
  3. Synthesizes deterministic preview WAV via `previewAudio.ts` and stores under `previews/<id>.wav`.
  4. Inserts row into `catalog_stems`. Cleans up both R2 keys on DB failure.
- **Response `201`:** `{ id, stem }`.

### `GET /api/v2/stems/:id/original`
- **Access:** Protected (`403 Forbidden` if unauthorized).
- **Query / Headers:**
  - Mode A (Publisher): `?mode=publisher&wallet=<G>&nonceId=<uuid>&signature=<hex128>` -> checks `wallet === row.payee_wallet` and valid single-use nonce signature.
  - Mode B (Settled Buyer): `?mode=buyer&payer=<G>&orderId=<hex64>&nonceId=<uuid>&signature=<hex128>` -> verifies valid single-use nonce signature by `payer`, checks `license_orders` (or queries Soroban RPC `settled(payer, orderId)` + verifies transaction envelope/events if not yet cached in `license_orders`), confirms `stem.id` (or `source_digest` + `grant_signature`) is part of that settled order, and confirms stored lossless original hash equals `row.source_digest` before streaming `catalog/<id>.wav` (`Cache-Control: private, no-store`).

### `POST /api/v2/stems/:id/unlist`
- **Request:** `{ wallet, nonceId, signature }`
- **Authorization:** Verified SEP-53 nonce for `action = 'unlist_stem'`, `resourceId = id`, and `row.payee_wallet === wallet`.
- **Behavior:** Sets `active = false, unlisted_at = now()` on `catalog_stems`. Never deletes the row or R2 objects so historical orders remain verifiable.

### `PUT /api/v2/musicians/:wallet`
- **Request:** `{ nonceId, signature, displayName, bio, genres }`
- **Authorization:** Verified SEP-53 nonce for `wallet`. Upserts `musician_profiles`.

### `GET /api/v2/musicians/:wallet/dashboard`
- **Access:** Publicly readable aggregate or wallet-scoped view (no private keys or buyer secrets stored/returned).
- **Response `200`:**
  ```json
  {
    "wallet": "G...",
    "totalEarnedStroops": "150000000",
    "totalSalesCount": 5,
    "listings": [ /* active + unlisted stems with salesCount and earnedStroops */ ],
    "bestSellers": [ /* top stems sorted by earnedStroops DESC */ ],
    "sales": [
      {
        "orderId": "hex64",
        "txHash": "hex64",
        "ledger": 6300100,
        "stemId": "uuid",
        "stemTitle": "Warm Sub",
        "priceStroops": "30000000",
        "buyerWallet": "G...",
        "createdAt": "ISO-8601"
      }
    ]
  }
  ```

### `POST /api/v2/orders`
- Accepts `{ purchase, txHash, stemIds }`.
- Validates that all 3 stems exist in `catalog_stems` (with `active = true` or already settled on-chain at a prior block for idempotent re-sync), verifies `orderDigest`, verifies Soroban settlement via `lookup()`, builds `item_payouts = [{ slot, stemId, payee, priceStroops }]`, and upserts `license_orders`.

---

## 3. Private Client Review Link Endpoints

### `POST /api/v2/reviews`
- Use the wallet as the resource ID for `create_review`. Submit one to six canonical 48 kHz stereo PCM16 previews, up to 24 MiB each. Send a single multipart request up to 240 MiB in this order. Start with the `metadata` field (up to 1 MiB), follow with `v0` through the last selected version in order and finish with `deliverable` (up to 96 MiB) only when authorized. The service checks the nonce before storing audio. Duplicate, missing and out-of-order files fail validation. The optional zero-based `deliveryIndex` selects the version matching the signed recipe. Send `briefJson` as JSON text and `reviewKitJson` as serialized JSON containing the original UTF-8 `policy` and `validators` strings. The service verifies the WAV against the registered settlement and supplied setup before accepting delivery.
- **Payload:** Multipart form (`metadata` JSON + `v0`, `v1`... preview mix WAV files) authenticated by producer's SEP-53 `nonceId` + `signature`.
- **Metadata:** `{ wallet, nonceId, signature, projectTitle, campaignLabel, expiresInHours (1..336), multitrack?, previewAllowed?, deliverableAllowed, orderId?, orderDigest?, txHash?, briefJson?, reviewKitJson?, deliveryIndex?, versions: [{ sourceProject?, sourceVersion?, draftDigest?, versionNumber, label, notes, recipeHex, durationSeconds }] }` plus ordered `v0`… preview fields and an optional `deliverable` when licensed delivery is authorized. The current Zod schema in [reviewInput.ts](../../../apps/workspace-service/src/reviewInput.ts) defines exact limits and mode constraints.
- **Response `201`:** `{ id, token, expiresAt }` (note: raw `token` is returned only on creation; Postgres stores only `SHA-256(token)`).

### `GET /api/v2/reviews/:token`
- Returns `404` / `410` if token digest is missing, `revoked = true`, or `expires_at <= now()`.
- **Response `200`:** Link metadata plus `versions`, `comments`, decision history and the multitrack marker. Preview and evidence hashes are checked against stored object bytes when served.

### `GET /api/v2/reviews/:token/versions/:versionId/audio`
- Streams `audio/wav` preview mix for that review version (`Cache-Control: private, no-store`).

### `POST /api/v2/reviews/:token/comments`
- **Request:** `{ versionId, authorName, timestampMs, body, replyTo? }` (bounded lengths, control chars rejected). `replyTo`, when present, must identify a comment on the same review version.
- **Response `201`:** Created comment row.

### `POST /api/v2/reviews/:token/comments/:commentId/state`
- **Request:** `{ resolved: boolean }` updates the comment's resolved state while the review link remains active.

### `POST /api/v2/reviews/:token/decision`
- **Request:** `{ event, browserSignature }`. The browser signs the canonical event fields, which bind the review, version, preview digest, decision and any licensed delivery associations.
- **Response `200`:** A `stemproof/decision/1` receipt with the browser signature and service signature. Identical retries return the recorded receipt. See the [canonical receipt fields](../../../packages/ui/src/receipt.ts).

### `GET /api/v2/reviews/:token/deliverable`, `/listening`, `/evidence`
- Each route requires an active, unexpired link with delivery enabled and enforces the approved-version gate. `/deliverable` returns the licensed WAV, `/listening` returns the listening WAV, and `/evidence` returns the `.stpf` evidence backup for licensed multitrack delivery links. Responses are private and non-cacheable.

### `GET /api/v2/reviews/:token/previews/:request`
- Streams the preview for the latest approved decision with the matching request ID. It is available only when preview sharing is enabled and the approved version satisfies the delivery gate.

### `POST /api/v2/reviews/:id/revoke`
- **Request:** `{ wallet, nonceId, signature }` (authenticated producer wallet). Sets `revoked = true`.

### `GET /api/v2/reviews?wallet=<G>&nonceId=<uuid>&signature=<hex>`
- A single-use `list_reviews` challenge with resource ID `wallet` returns the producer links with status, decision, versions, comments, comment counts, expiry and revoke state. Neither the token nor its digest is returned. Use the review ID as the resource ID for `revoke_review`.

## 4. Additional current route groups

These routes are part of the current workspace service even though they were added after the first Marketplace API draft.

| Method and path | Purpose and access |
|---|---|
| `POST /api/v2/permissions` | Wallet-challenged private license inbox, request and reply operations. The signed payload selects `license_inbox`, `license_request` or `license_reply`; see [permissions implementation](../../../apps/workspace-service/src/permissions.ts). |
| `POST /api/v2/stems/:id/report` | Wallet-challenged ownership report for a catalog recording. |
| `POST /api/v2/reports` | Wallet-challenged list of reports submitted by the caller. |
| `POST /api/v2/reports/queue` | Operator-wallet-challenged report queue; enabled by `REPORT_OPERATORS`. |
| `POST /api/v2/reports/:id/close` | Designated operator records a resolution and internal note under a fresh wallet challenge. |
| `POST /api/v2/sync/open`, `POST /api/v2/sync/close` | Open or close a wallet-bound encrypted Studio sync session. |
| `GET /api/v2/sync/revision`, `GET /api/v2/sync/state`, `POST /api/v2/sync/state` | Read or compare-and-swap the encrypted workspace revision and envelope. |
| `POST /api/v2/sync/objects`, `GET /api/v2/sync/objects/:id` | Store and retrieve encrypted workspace chunks owned by the authenticated wallet session. |
| `/api/v3/*` | Routes to the current arrangement deployment profile. `/api/v3/history/*` forwards only prior-profile order and protected-original routes. |
| `/api/v3/supervisor/*` | Optional hosted Supervisor routes. Provider credentials and media processing limits are documented in the [workspace service guide](../../../apps/workspace-service/README.md#supervisor). |

`POST /api/v2/auth/nonce` accepts the current action names implemented in [authNonce.ts](../../../apps/workspace-service/src/authNonce.ts). Challenges are single-use and bind a wallet, action, resource ID and nonce. Do not assume that an action string accepted by an older API client is still supported.
