# Trust boundaries and service keys

See the [STRIDE threat model](../threats.md) for the full guard, test, proof and open-boundary matrix across every component.

## Offline review inputs

Authenticate the exact kit SHA-256 manifest through a separately verified publisher channel before opening HTML or running code. Obtain the client brief from the client and the policy and validator digest directly from the independent reviewer. Compare full fingerprints, deployment, network and ledger coverage. The co-hosted example files establish only the controlled exercise. Never carry them into personal review. A valid receipt attests transfers under the selected quorum assumptions. It cannot establish deployed code, copyright ownership or clearance.

## Wallet-bound recognition

Policies use schema `stemproof/policy/2`. The [policy reader](../../crates/verification/src/policy.rs) pins the network passphrase, protocol 30, epoch, checkout contract, native asset contract, deployment WASM hash, issued time, ledger interval and validator file SHA-256. The `signers` array is optional and supplies display labels and participant IDs. Each musician entry includes its payout address; an editor entry has no payout.

The [recognition check](../../crates/verification/src/identity.rs) resolves a signing key in three ways:

- A policy roster entry with a matching payout passes. A differing payout fails with `PAYOUT_MISMATCH`.
- With no matching roster entry, a musician key equal to its on-chain payout address passes as `WALLET_VERIFIED`, and an editor key equal to the paying wallet passes the same way.
- Any other key returns `UNKNOWN_SIGNER` as Unknown when a policy is present, or `NO_POLICY` when it is absent.

The Studio catalog serves a live policy from `/api/v3/trust` whose `signers` array is empty and whose upper ledger bound is the current Testnet head plus the reviewed coverage span. Wallet-bound recognition therefore works without a hosted enrollment service. The checked-in [example policy](../../fixtures/orbit/trust/policy.json) carries display labels for the controlled demo accounts; labels and roster entries are display hints, not proof of identity. Confirm identities, rights and intended payout destinations separately. Only the project client can confirm the campaign brief.

There is no hosted signing authority, managed enrollment service, policy issuance service or root distribution server. Wallet proofs establish control of the signing account, not ownership of a recording. A new contract or a Testnet reset needs a new profile with independently checked deployment values; existing orders stay on their original profile and contract. Use `stemproof policy enroll` only to assemble a reviewed deployment, roster and validator file into a policy snapshot, and `stemproof policy check` to validate one.

## Decision signing and rotation

Configure the workspace service with `REVIEW_SIGNING_SEED`, a dedicated random 32-byte Ed25519 seed in lowercase hex. Provision it through the service secret manager. Never reuse a payment or encryption key. Keep the same protected value on every service instance. Missing or invalid configuration prevents new signed decisions while playback, purchases and offline replay remain separate. The local `pnpm dev` launcher generates a temporary development seed unless `REVIEW_SIGNING_SEED` is set; runbook rehearsals do the same in their disposable process.

Run `node scripts/review-public-key.mjs > service-keys.json` with the service environment in a protected operator session. The script prints only a JSON array of raw public keys. Distribute that file and authenticate its fingerprint separately from the receipt, before disconnecting. For routine rotation add the new public key to the trusted list, distribute the list, then switch the secret. Retain previously trusted keys for older receipts. Treat a compromised key as a separate incident. Removing it makes its receipts unresolved. Receipt time comes from the accepting service.

Both signatures use Ed25519 over UTF-8 bytes of compact JSON arrays without a BOM or trailing newline. Use the exact stored strings with no Unicode normalization. Identifiers and signatures use lowercase hex or UUID strings. The version number is a positive integer. Missing associations have JSON null values. The canonical arrays in `packages/ui/src/receipt.ts` are reproduced by `crates/verification/src/approval.rs`.

- Event fields in order are `"stemproof/event/1", reviewId, versionId, versionNumber, label, previewHash, campaignLabel, campaignId, orderDigest, editionDigest, requestId, authorName, note, decision, browserKey`.
- Acceptance fields are `"stemproof/decision/1", eventArray, browserSignature, decisionId, decidedAt, keyId`. The event is a nested array. The service key ID is SHA-256 of the raw public key. Preview hash is SHA-256 of all reviewed WAV bytes. Times are UTC ISO 8601.
- The service locks the link, checks the exact version and association, verifies the signed event and saves receipt and status atomically. An identical retry returns the same receipt. The browser retains an unconfirmed request in memory for retry. A reload or new device can create a new key. An unsigned historical record stays unsigned.
- A campaign label is producer supplied. Only the verified delivery version receives campaign, order and edition identifiers. The service also supplies the review application and could misrepresent browser activity. Neither key attests legal identity. Verify licensed audio and payment separately. CLI exit codes are 0 for all decision checks passing, 1 for contradiction, 2 for missing trust or audio and 3 for usage or I/O.

## Private links, permissions and ownership reports

Review links carry a random token in the URL fragment. The service stores only its SHA-256 digest, rejects expired or revoked links with HTTP 410, keeps review objects private in object storage, and prunes their previews, brief and kit on expiry. Review routes use private, no-store responses. Exclude `/api/v2/reviews/*` paths, query strings and request bodies from access logs and analytics. Reviewer names are self-reported, and anyone with an active link can comment or submit a decision. The service operator can read the stored review material.

Private recording permissions use single-use wallet challenges bound to the action and request digest. The workspace stores proposed terms, campaign and recipient IDs, buyer wallet and signed response in readable form; the operator can read them, and they stay out of the public catalog. A musician counteroffer is a signed offer. The buyer's checkout authorizes payment. Wallet control does not prove recording ownership. No recut permission locks the arrangement; any other locked recording also prevents a recut of the whole mix.

Set `REPORT_OPERATORS` to a comma-separated allowlist of designated Stellar public wallet addresses. An empty list disables private queue access. Operators open My reports on their own musician dashboard, sign the read challenge, then choose Review private queue. Review cases in submission order. Supply separate internal notes and an outcome safe for the reporter. Confirm review and sign the closure. The service stores the reviewing wallet, notes, outcome and time on the case in one conditional update. Closure leaves the listing unchanged and allows a later report. A report does not determine ownership.

## Exposure and outage

The service sees account, role, public keys, payout binding, project code, transfer kind, size, recipients, private offers and timing. Encrypted Studio sync stores ciphertext in PostgreSQL and object storage, while the service holds the account key and can read synced works. Review uploads, briefs and private offers are readable by the operator. Minimize logs to operation, coarse result and opaque correlation ID. Exclude query strings, messages, tokens, agreements, recordings, keys for decryption and wallet material. Browser-local guest projects stay on the device until explicitly copied. No server recovery of a lost wallet or recovery password exists.

Wallet-bound recognition and historical replay do not depend on a hosted enrollment or signing service. Missing review signing configuration prevents new signed decisions; existing receipts stay verifiable with their recorded public keys. Keep local projects, portable requests, receipt collection, private deliveries and standalone verification independent. Never auto-switch provenance or convert an unavailable finding into a pass. If hosted services are unavailable, keep existing downloads and offline checks available and disclose which online step is blocked.

## Project lifecycle

1. A publisher with a payout wallet creates a recording and signs a standing grant describing permitted edits, price, payout and validity window. A buyer can browse marked previews without a wallet. Lossless originals require a confirmed purchase or publisher authorization.
2. Sign in with a Stellar wallet. Guests can work locally; copying a guest draft to the account stores an encrypted workspace managed by the service. Create or open a Studio project, add recordings and review the intended campaign and recipient. A private offer may be requested from the musician and answered with a signed counteroffer.
3. Checkout validates active grants, permissions, price and window in the contract, requires payer authorization and pays external musicians atomically. A self-owned recording pays nothing. The browser records the transaction and resumes from its saved journal if interrupted.
4. The collector assembles archived ledger evidence after the checkpoint and the workspace records the confirmed order. The producer can then request protected originals with a wallet challenge, render the mix and sign the edition.
5. Share a private review link with ordered previews and, when permitted, the signed delivery. The client comments or decides a version. A decision names one version; the matching delivery stays locked until the approved version matches. Preview-only links cannot export the WAV.
6. The client downloads the delivery and evidence, obtains the client brief from the client and the policy and validators from an independent source, and verifies offline in the browser or CLI. A pass holds for the supplied inputs and policy. Recheck online access and revocations separately.

## Release configuration

Use [.env.example](../../.env.example) and the [workspace service guide](../../apps/workspace-service/README.md) for the deployment contract.

- `WORKSPACE_NETWORK`, `WORKSPACE_PROFILE` and `WORKSPACE_CHECKOUT` must match the base profile in [receipt-service config](../../apps/receipt-service/src/config.ts). Studio's current and historical arrangement profiles are defined separately in [deployment.ts](../../packages/stellar/src/deployment.ts).
- The collector requires the matching `RECEIPT_PROFILE`. Run one writer per SQLite volume and keep the matching collector available for outstanding orders.
- `REVIEW_SIGNING_SEED` signs review decisions. `REPORT_OPERATORS` enables private moderation. Optional webhook and Supervisor settings are documented in the workspace guide.
- No authority, issuer or Playground environment variables are required. Deploy the additive database schema first, keep the object bucket private, and preserve existing database rows, issued receipts and object keys across rollback. Closing or revoking a review link stops future downloads; downloaded copies remain available.
