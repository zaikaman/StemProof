# Feature specification — StemProof for Full Orbit

**Branch** `main` · **Created** 2026-12-15 · **Target** December 29 · **Status** Planned

This increment builds on [music licensing v1](../verify-music-licenses/spec.md). Keep its signed formats, three-part XLM purchase, offline verifier and historical controls. The connected path adds convenience without transferring signing authority to the service.

## User scenarios and independent acceptance

### User Story 1 — Judge the offline proof (P1)

A judge can try the identical recordings without an account, inspect genuine Stellar evidence and leave with a reproducible demonstration.

**Independent test** — On a clean machine run the documented demo, then disconnect. A and B have identical audio and valid settlements. Changing the independent brief reverses only the matching edition. Export the matching PDF and reject altered or unsupported evidence.

### User Story 2 — Start a managed team (P1)

A producer can start with authenticated testnet configuration and enroll collaborators without collecting technical files. Reviewers retain the independent path.

**Independent test** — Create a standard project without manual trust input. Verify a genuine binding independently. Substitute a wrong payout or expired deployment and observe a blocked enrollment. Reopen a historical project with its dated policy.

### User Story 3 — Join and sign on a phone (P1)

An invited musician can authenticate, confirm an original recording, set up signing and a test wallet, and explicitly approve the reviewed terms.

**Independent test** — At 375px use a real invitation or a portable request. Reject a wrong WAV, key and wallet. Sign a quote and then a distinct final offer. Verify both signatures and check a replacement credential cannot sign as the old key.

### User Story 4 — Collect approvals across devices (P1)

A producer can move a local draft into a private workspace, exchange quotes and obtain three approvals without relaying files manually.

**Independent test** — Use isolated producer and musician sessions. Reopen on a second device, negotiate a revision, reject a stale response and receive three current consents. A revoked guest cannot fetch the recording. Repeat one portable exchange offline.

### User Story 5 — Settle and explain three payments (P1)

A producer sees the exact XLM obligation before authorizing a single checkout. Musicians and judges can distinguish submission, settlement and verified evidence.

**Independent test** — Replay a genuine receipt offline, reject a different order and prove rollback in the contract suite. In an approved fresh pilot interrupt confirmation, recover once and reconcile each balance and fee without resending.

### User Story 6 — Deliver the right licensed mix (P1)

A client can approve an independent brief, open a protected delivery, understand restrictions, download permitted files and request changes. An editor can make a permitted cut.

**Independent test** — In a separate client profile switch briefs, verify a permitted download offline, request a change and revoke hosted access. Reject a source-restricted export and a prohibited recut. Reverify an authorized six-second edition.

### User Story 7 — Resume and recover without coaching (P2)

Returning participants see their next action and can recover from interruptions on mobile, keyboard and desktop.

**Independent test** — Reopen an interrupted project, identify the outstanding person, resolve the issue using keyboard alone and complete the task at phone width. Switch the independent client brief offline. Confirm that the other WAV passes, both payments remain valid and the report identifies the campaign conflict.

## Functional requirements

| ID | Required outcome | Story |
|---|---|---|
| FR-01 | One-command, account-free replay with attributable WAVs, briefs, evidence, download kit, correct reports and explicit limitations. | US1 |
| FR-02 | Default managed trust with authenticated configuration, signer and payout ownership, versioned records, revocation and independent offline validation. | US2 |
| FR-03 | Retain custom reviewer enrollment and existing portable trust material. Unknown provenance blocks verification. | US2 |
| FR-04 | Verified sign-in, multiple project roles, secure sessions, device recovery and explicit local signing of exact terms. | US3 |
| FR-05 | Guided testnet account setup and recording checks with mismatch recovery. No collection of wallet secrets. | US3 |
| FR-06 | Consent-based private sync, secure invitations, scoped access, inbox, automatic updates and delivery retries. | US4 |
| FR-07 | Independent campaign confirmation, signer selection, negotiation and per-revision consent with an offline alternative. | US4 |
| FR-08 | Atomic three-payee testnet checkout with durable recovery, wallet approval, receipts, per-payee status and inspectable evidence. | US5 |
| FR-09 | Recipient-scoped playback, permitted exports, expiry, revocation, revision requests and independent review of original and recut. | US6 |
| FR-10 | Accessible task-first navigation, actionable states, responsive layouts and offline client reports. | US7 |
| FR-11 | Reproducible source build, deployable services, evidence-backed README, two-minute demo narrative and candid release report. | Release |

## Success criteria

- **SC-01** A clean checkout reproduces the two genuine purchases offline. Every negative control in the [v1 criteria](../verify-music-licenses/spec.md) remains fail-closed.
- **SC-02** One new connected project reaches three signed consents without manual JSON or trust-file exchange. No private keys leave their holders.
- **SC-03** One authorized testnet checkout has exactly three expected payouts. A failed final transfer leaves no partial settlement. No unsupported live claims.
- **SC-04** The intended client retrieves and independently verifies authorized material. Expired, revoked and unrelated sessions cannot fetch protected content.
- **SC-05** Check v1 SC-002 and SC-006 with both briefs. Switch the independent client brief offline. Confirm that the other WAV passes, both payments remain valid and the report identifies the campaign conflict.
- **SC-06** Publishable evidence identifies the tested build, public references, limitations and rehearsal outcomes. Keep the 90-second proof within a two-to-three-minute walkthrough.

## Edge cases and scope

Handle stale sessions, concurrent changes, missing or contradictory proofs, account replacement, expired grants, wrong network, uncertain submission and interrupted downloads. Never imply that a signature proves ownership, sample clearance or distributor acceptance. Public access to the demo confers no access to private projects.

Defer fiat, mainnet spending, billing, enterprise features, DAW integrations, arbitrary track protocols and unrelated Stellar additions. No external deployment, real invitations, new spending, publication or submission without authorization.
