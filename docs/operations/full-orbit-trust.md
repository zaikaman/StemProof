# Trust boundaries for Full Orbit

## Current offline review

Authenticate the exact kit SHA-256 manifest through a separately verified publisher channel before opening HTML or running code. Obtain the client brief from the client and the policy and validator digest directly from the independent reviewer. Compare full fingerprints, deployment, network and ledger coverage. The co-hosted example files establish only the controlled exercise. Never carry them into personal review. A valid receipt attests transfers under the selected quorum assumptions. It cannot establish deployed code, copyright ownership or clearance.

## Required before managed enrollment

The reviewer checks the testnet passphrase, native asset, contract, WASM digest, epoch, ledger interval and validator quorum independently. Verify each person's role out of band. Require separate single-use subject, Ed25519 and payout challenges. Neither an email session nor a transfer key authorizes signing, spending or roster issuance.

Keep the authority signing key non-exportable in a dedicated signing service under independent reviewer control. Separate operations and approval. Require two custodians for provisioning, rotation and emergency revocation. Distribute the pinned public root fingerprint and issuer ID to clients outside the workspace and the WAV, confirming them via a second authenticated channel. A root change needs independent re-enrollment. Never accept a self-supplied root, a producer countersigning their own binding or a key recovered from an invitation.

Sign immutable policy versions with issuance time, validity, epoch, ledger interval and validator digest. Archive the signed revocation snapshot and next-update time with each version. Reject future issuance, overlapping contradictory versions, expired snapshots for current work and unknown epochs. After reset stop new enrollment until deployment and validators are rechecked. For historical review use the version covering the purchase and disclose the snapshot date. Check effective revocation at signing and purchase. A later withdrawal preserves earlier history unless compromise covers that period. Incomplete coverage stays Unknown. A conflicting signature fails. Never reinterpret an old purchase as a current authorization.

## Exposure and outage

The service sees account, role, public keys, payout binding, project code, transfer kind, size, recipients and timing. Minimize logs to operation, coarse result and opaque correlation ID. Exclude query strings, messages, tokens, agreements, recordings, keys for decryption and wallet material. Encrypt private artifacts on the client. No server recovery of a lost signing or transfer key.

Withhold managed setup on missing authority, stale status or identity outage. Offer a user-selected independent review with its own inputs. Keep local projects, portable requests, receipt collection and standalone verification independent. Never auto-switch provenance or convert an unavailable finding into a pass.

## Phase 4 operator setup

Managed issuance is opt-in. Keep the local and standalone builds available during setup. The deployment operator supplies WORKSPACE_AUTHORITY as a JSON object through service configuration. Keep WORKSPACE_AUTHORITY_TOKEN in the server secret manager. Invalid or missing configuration disables issuance. No authority private key belongs in the workspace process.

| Field | Required independent check |
|---|---|
| issuer, publicKey | Unique issuer ID for this key and 32-byte Ed25519 public key in lowercase hex. Never reuse a participant key. |
| reviewer | UUID of a verified member with reviewer access to the relevant project. Confirm their identity and custody separately. |
| endpoint | Dedicated HTTPS signing endpoint without embedded credentials, query or fragment. It must enforce reviewer approval and deployment restrictions before signing the exact canonical request body. Return JSON containing signature as 64 bytes of lowercase hex. A service bearer token alone must never authorize arbitrary signatures. |
| firstLedger, lastLedger, expires | Approved inclusive ledger interval within this deployment and exclusive UTC ISO expiry. Require fresh independent approval after expiry. |
| deploymentDigest, validatorDigest | Lowercase SHA-256 of canonical TESTNET_IDENTITY and of the exact UTF-8 validator file respectively. Compare against separately authenticated originals before provisioning. |

After checking the [deployment](../../packages/stellar/src/identity.ts) and quorum, inspect the local values from the repository root with PowerShell.

~~~powershell
node --input-type=module -e "import {deploymentDigest} from './apps/workspace-service/src/trust.ts'; console.log(deploymentDigest)"
(Get-FileHash fixtures/trust/validators.toml -Algorithm SHA256).Hash.ToLowerInvariant()
~~~

Provision VITE_STEMPROOF_ROOTS before building the connected client. It is a JSON array of objects containing issuer and publicKey only. Authenticate that build independently. Keep old public issuers for historical review only. A new key requires a distinct issuer and an independently approved new roster. Close or revoke old bindings with the original authority before switching. If custody is lost, stop issuance, remove the affected root and obtain a new independent review. Never recover a root from the signed package. Standalone users can select the same public array through **Independent roots** after verifying it separately.

## Project lifecycle

1. Use verified members. Guest bearer links cannot enroll. From Team, open managed setup for a shared project. An empty project stays pending. Use the [project operations](../../specs/full-orbit/contracts/connected.md#phase-4-enrollment-wire-details) for proof submission and independent reviewer decisions. The phone wallet flow belongs to Phase 5.
2. Confirm the assignment, public fingerprints, payment destination, validator digest and ledger range independently. Approve the binding IDs with a policy. Wrong destinations, disputes and lost keys require reviewer intervention. Revoke the old binding before renewal or replacement. Require both fresh signatures for a musician.
3. Studio retrieves the current policy on entry. It checks project status on focus and every 30 seconds and closes managed setup on expiry, loss of access or invalidation. This is a setup check. Checkout still requires its own network preflight and consents. Use **Use independent review files** to switch explicitly.
4. After a purchase, refresh the policy snapshot through the reviewer before export. In Team choose **Review project WAV**, then select the matching ledger range and **Save signed package**. On disk open the authenticated verifier, choose **Managed review**, supply independently verified roots if needed, and open **Signed package**. Choose the client brief separately. The verifier requires purchase time within the signed interval and through the snapshot date. It conservatively blocks the entire policy from the first effective withdrawal. The v1 signatures carry no separate trusted signing timestamp. The reviewer must check provenance at issuance. Offline evidence cannot establish subsequent revocations.
5. Restore policy, binding, event and revocation tables together. On rollback disable v2 writes, preserve signed history and restore the prior service. Do not drop the additive tables or serve a rolled-back status as current.
