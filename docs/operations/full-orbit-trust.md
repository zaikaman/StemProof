# Trust boundaries for Full Orbit

## Current offline review

Authenticate the exact kit SHA-256 manifest through a separately verified publisher channel before opening HTML or running code. Obtain the client brief from the client and the policy and validator digest directly from the independent reviewer. Compare full fingerprints, deployment, network and ledger coverage. The co-hosted example files establish only the controlled exercise. Never carry them into personal review. A valid receipt attests transfers under the selected quorum assumptions. It cannot establish deployed code, copyright ownership or clearance.

## Hosted wallet enrollment

The [isolated testnet signer](../../apps/signing-service/README.md) checks the project and enrollment records before signing a policy. The operator independently checks the testnet passphrase, native asset, contract, WASM digest, epoch, ledger interval and validator quorum. Wallet proofs establish control of the enrolled account. Confirm identities, rights and intended payout destinations separately. Only the project client can confirm the campaign brief. The producer activates the verified roster through the isolated signer.

Keep the authority key in the separate Heroku app. The runtime imports a non-extractable key, but operators with config access can read the underlying secret. Use separate custodians for provisioning, rotation and emergency revocation. Distribute the pinned public root fingerprint and issuer ID to clients outside the workspace and the WAV, confirming them via a second authenticated channel. A root change needs independent re-enrollment. Never accept a self-supplied root, a producer countersigning their own binding or a key recovered from an invitation.

Sign immutable policy versions with issuance time, validity, epoch, ledger interval and validator digest. Archive the signed revocation snapshot and next-update time with each version. Reject future issuance, overlapping contradictory versions, expired snapshots for current work and unknown epochs. After reset stop new enrollment until deployment and validators are rechecked. For historical review use the version covering the purchase and disclose the snapshot date. Check effective revocation at signing and purchase. A later withdrawal preserves earlier history unless compromise covers that period. Incomplete coverage stays Unknown. A conflicting signature fails. Never reinterpret an old purchase as a current authorization.

## Exposure and outage

The service sees account, role, public keys, payout binding, project code, transfer kind, size, recipients and timing. Minimize logs to operation, coarse result and opaque correlation ID. Exclude query strings, messages, tokens, agreements, recordings, keys for decryption and wallet material. Encrypt private artifacts on the client. No server recovery of a lost signing or transfer key.

Withhold managed setup on missing authority, stale status or identity outage. Offer a user-selected independent review with its own inputs. Keep local projects, portable requests, receipt collection and standalone verification independent. Never auto-switch provenance or convert an unavailable finding into a pass.

## Operator setup

Managed issuance is opt-in. Keep the local and standalone builds available during setup. The deployment operator supplies WORKSPACE_AUTHORITY as a JSON object through service configuration. Keep WORKSPACE_AUTHORITY_TOKEN in the server secret manager. Invalid or missing configuration disables issuance. No authority private key belongs in the workspace process.

| Field | Required independent check |
|---|---|
| issuer, publicKey | Unique issuer ID for this key and 32-byte Ed25519 public key in lowercase hex. Never reuse a participant key. |
| endpoint | Dedicated HTTPS signing endpoint without embedded credentials, query or fragment. It must validate account enrollment, project records and deployment restrictions before signing the exact canonical request body. Return JSON containing signature as 64 bytes of lowercase hex. A service bearer token alone must never authorize arbitrary signatures. |
| firstLedger, lastLedger, expires | Approved inclusive ledger interval within this deployment and exclusive UTC ISO expiry. Require fresh independent approval after expiry. |
| deploymentDigest, validatorDigest | Lowercase SHA-256 of canonical TESTNET_IDENTITY and of the exact UTF-8 validator file respectively. Compare against separately authenticated originals before provisioning. |

After checking the [deployment](../../packages/stellar/src/identity.ts) and quorum, inspect the local values from the repository root with PowerShell.

~~~powershell
node --input-type=module -e "import {deploymentDigest} from './apps/workspace-service/src/trust.ts'; console.log(deploymentDigest)"
(Get-FileHash fixtures/trust/validators.toml -Algorithm SHA256).Hash.ToLowerInvariant()
~~~

Provision VITE_STEMPROOF_ROOTS before building the connected client. It is a JSON array of objects containing issuer and publicKey only. Authenticate that build independently. Keep old public issuers for historical review only. A new key requires a distinct issuer and an independently approved new roster. Close or revoke old bindings with the original authority before switching. If custody is lost, stop issuance, remove the affected root and obtain a new independent review. Never recover a root from the signed package. Standalone users can select the same public array through **Independent roots** after verifying it separately.

## Project lifecycle

1. Use verified members. Guest bearer links cannot enroll. Open the shared project from Inbox. Invite musicians for drums, bass and keys. Each musician proves control of their signing and payout wallet. The producer registers the editor wallet. The client confirms the campaign brief independently.
2. Confirm the assignment, public fingerprints, payment destination, validator digest and ledger range independently. The producer opens managed setup to activate an eligible roster. For a replacement, withdraw the existing binding first and repeat wallet verification.
3. Studio retrieves the current policy on entry. It checks project status on focus and every 30 seconds and closes managed setup on expiry, loss of access or invalidation. This is a setup check. Checkout still requires its own network preflight and consents. Use **Advanced options · Import review files** to switch explicitly.
4. After a purchase, open managed review as the producer or client while online to refresh the snapshot before export. In Team choose **Review project WAV**, then select the matching ledger range and **Save signed package**. On disk open the authenticated verifier, choose **Managed review**, supply independently verified roots if needed, and open **Signed package**. Choose the client brief separately. The verifier requires purchase time within the signed interval and through the snapshot date. It conservatively blocks the entire policy from the first effective withdrawal. The v1 signatures carry no separate trusted signing timestamp. Check provenance at issuance. Offline evidence cannot establish subsequent revocations.
5. Restore policy, binding, event and revocation tables together. On rollback disable v2 writes, preserve signed history and restore the prior service. Do not drop the additive tables or serve a rolled-back status as current.

## Decision signing and rotation

Configure the workspace service with `REVIEW_SIGNING_SEED`, a dedicated random 32-byte Ed25519 seed in lowercase hex. Provision it through the service secret manager. Never reuse a payment or encryption key. Keep the same protected value on every service instance. Missing or invalid configuration prevents new signed decisions while playback, purchases and offline replay remain separate. The disposable development catalog generates a temporary seed unless supplied with one.

Run `node scripts/review-public-key.mjs > service-keys.json` with the service environment in a protected operator session. The script prints only a JSON array of raw public keys. Distribute that file and authenticate its fingerprint separately from the receipt, before disconnecting. For routine rotation add the new public key to the trusted list, distribute the list, then switch the secret. Retain previously trusted keys for older receipts. Treat a compromised key as a separate incident. Removing it makes its receipts unresolved. Receipt time comes from the accepting service.

Both signatures use Ed25519 over UTF-8 bytes of compact JSON arrays without a BOM or trailing newline. Use the exact stored strings with no Unicode normalization. Identifiers and signatures use lowercase hex or UUID strings. The version number is a positive integer. Missing associations have JSON null values. The canonical arrays in `packages/ui/src/receipt.ts` are reproduced by `crates/verification/src/approval.rs`.

- Event fields in order are `"stemproof/event/1", reviewId, versionId, versionNumber, label, previewHash, campaignLabel, campaignId, orderDigest, editionDigest, requestId, authorName, note, decision, browserKey`.
- Acceptance fields are `"stemproof/decision/1", eventArray, browserSignature, decisionId, decidedAt, keyId`. The event is a nested array. The service key ID is SHA-256 of the raw public key. Preview hash is SHA-256 of all reviewed WAV bytes. Times are UTC ISO 8601.
- The service locks the link, checks the exact version and association, verifies the signed event and saves receipt and status atomically. An identical retry returns the same receipt. The browser retains an unconfirmed request in memory for retry. A reload or new device can create a new key. An unsigned historical record stays unsigned.
- A campaign label is producer supplied. Only the verified delivery version receives campaign, order and edition identifiers. The service also supplies the review application and could misrepresent browser activity. Neither key attests legal identity. Verify licensed audio and payment separately. CLI exit codes are 0 for all decision checks passing, 1 for contradiction, 2 for missing trust or audio and 3 for usage or I/O.

## Ownership reports

Set `REPORT_OPERATORS` to a comma-separated allowlist of designated Stellar public wallet addresses. An empty list disables private queue access. Operators open My reports on their own musician dashboard, sign the read challenge, then choose Review private queue. Review cases in submission order. Supply separate internal notes and an outcome safe for the reporter. Confirm review and sign the closure. The service stores the reviewing wallet, notes, outcome and time on the case in one conditional update. Closure leaves the listing unchanged and allows a later report. A report does not determine ownership.
