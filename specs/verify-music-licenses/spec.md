# Feature Specification: StemProof music licensing and offline verification

**Working Branch**: `main`

**Created**: 2026-12-14 23:20+07:00

**Status**: Historical v1 specification; superseded by Marketplace Platform

**Input**: [StemProof idea](../../IDEA.md) — A producer pays three musicians in one Stellar transaction and delivers a playable WAV. A client can check the recordings, signed permissions and payments offline against an independently supplied campaign brief.

> Historical v1 feature specification. Its original scope and acceptance language do not describe the full current product. See the [Marketplace Platform specification](../marketplace-platform/spec.md) and [current rehearsal](../marketplace-platform/quickstart.md).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Check the right campaign offline (Priority: P1)

A client has two identical-sounding versions of a 15-second ad. Before publication, the client needs to identify the one licensed for the campaign and explain any discrepancy to the studio.

**Why this priority**: A genuine payment can belong to a different campaign. The client needs evidence tied to the exact recording and intended use, even if the studio is unavailable.

**Independent Test**: Give a reviewer two completed purchases with identical audio for different campaigns, the client's brief and a separately trusted list of signers and payment rules. On a disconnected second computer, open each file in an ordinary player and then in the standalone verifier.

**Acceptance Scenarios**

1. **Given** genuine files for campaigns A and B with identical audio, **when** the reviewer selects campaign A from the brief, **then** A passes all checks and B identifies the conflicting signed project. B's audio, signatures, recognized signers and payments still pass.
2. **Given** an otherwise matching file, **when** the reviewer changes one audio sample, substitutes agreement text or supplies another order's successful receipt, **then** the affected check identifies the discrepancy, independent results remain visible and the file cannot receive an overall pass.
3. **Given** a valid signature from an unfamiliar key, **when** the reviewer checks the file, **then** the signature passes, identity remains unknown and the reviewer can inspect the key fingerprint.
4. **Given** an offline review with a mismatch or unknown result, **when** the reviewer exports a report, **then** it preserves that result, names the affected part and includes the signed terms needed for follow-up.

---

### User Story 2 - License and pay three contributors together (Priority: P1)

A producer commissions drums, bass and keys from three musicians. Each musician sets a fixed price and signs permission for a specific recording and campaign. The producer reviews the complete order and approves one payment.

**Why this priority**: The studio and musicians need a reliable record that everyone received the agreed amount for the same order.

**Independent Test**: Use three original demo recordings and three contributor accounts, including one fresh address. Review signed offers, complete one checkout and compare the recipient amounts with the order. Check a separate invalid final payout before submission. Independently exercise a failure during execution in a controlled test and verify that all payouts roll back.

**Acceptance Scenarios**

1. **Given** three valid offers of 2 XLM each, **when** the producer authorizes checkout, **then** each musician receives 2 XLM in the same confirmed transaction, the eligible fresh account is created and the producer sees the payment reference and network fee separately.
2. **Given** an expired offer, altered amount, duplicate recording, invalid signature or unauthorized payer, **when** checkout is attempted, **then** nobody receives funds and the producer sees which condition failed.
3. **Given** the final payout fails, **when** the producer checks the order, **then** all three payouts remain unapplied and the producer can retry after correcting the cause and renewing any changed grants.
4. **Given** the connection drops after approval, **when** the producer reopens the order, **then** the studio reconciles the original payment before allowing another attempt. If it succeeded, evidence collection resumes without a second charge. A duplicate submission for the same order returns the existing outcome.
5. **Given** a confirmed order whose proof is still being collected, **when** the producer checks its status, **then** the studio shows the payment reference and pending evidence. It marks the order ready for offline use only after verifying the complete proof.
6. **Given** a contributor sends a preliminary quote, **when** anyone changes the quoted amount, destination, recipient or terms, **then** the producer sees that the quote is invalid. A quote alone cannot authorize payment.
7. **Given** collection cannot be registered before submission, **when** the producer approves, **then** the studio holds the payment unsent, explains the delay and checks that approval is still current before proceeding.

---

### User Story 3 - Deliver a playable master (Priority: P1)

The producer arranges the three recordings, delivers a private production WAV and shares a separate listening copy.

**Why this priority**: The client needs a playable master and the studio needs control over who receives the individual recordings.

**Independent Test**: Start with a completed order and three recordings permitting edits, finished distribution and source handoff. Export both copies, compare their audio in two ordinary players and check the evidence available in each.

**Acceptance Scenarios**

1. **Given** three licensed recordings permitting these edits and recuts, **when** the producer mutes a part, changes its gain, moves its entrance or trims it, **then** the timeline and playback reflect the edit and the exported master reproduces that arrangement.
2. **Given** permission to distribute the master and share all sources with the intended recipient, **when** the producer exports both copies, **then** each plays the same master. Only the private package includes separate sources, signed terms and payment evidence.
3. **Given** one musician permits distribution of the finished master only, **when** the producer attempts to share the sources, **then** the private WAV and evidence backup are blocked, the restriction is identified and the permitted listening copy remains available.
4. **Given** an editor has stripped the embedded evidence without changing the audio, **when** a reviewer supplies the matching backup, **then** verification succeeds. A backup for different audio or a different expected campaign cannot produce an overall pass.
5. **Given** any missing or ambiguous distribution permission, **when** the producer requests delivery, **then** all downloads are blocked and the affected part is named. If only source sharing is uncertain, a separately authorized finished copy remains available.

---

### User Story 4 - Make a permitted recut (Priority: P2)

Two weeks after delivery, the studio needs a six-second version of the same ad. The authorized editor wants to make the cut offline and prove which purchase covers it.

**Why this priority**: Reusing an agreement saves work on revisions once the original delivery is complete.

**Independent Test**: Open a completed production WAV offline, make a shorter cut with an authorized editor and compare both editions. Repeat using an unrecognized editor and a grant that forbids trimming.

**Acceptance Scenarios**

1. **Given** a permitted edit by the authorized editor, **when** they export a six-second version offline, **then** it carries its own signed arrangement, verifies against the original purchase and requires no new payment. The original remains independently verifiable.
2. **Given** an unapproved editor or an edit outside the agreed scope, **when** someone attempts to issue a verified recut, **then** StemProof blocks that action and identifies the relevant grant. Ambiguous permissions require human review.
3. **Given** a grant that forbids recuts but permits the agreed initial trim, **when** an authorized editor signs a different arrangement as an original, **then** the independent reviewer rejects it even when the editor signature and payment are genuine.

### Edge Cases

- If the reviewer supplies no expected campaign, show scope as undetermined. Two projects with the same display name remain distinct.
- If a file contains missing, truncated, duplicate, oversized or unsupported evidence, explain the problem and withhold affected results. An ordinary listening copy with no evidence is labeled “Evidence missing.”
- If trust information is missing or the receipt relies on another network, asset or checkout, withhold settlement approval. A file cannot choose its own trusted payment rules.
- If evidence collection is interrupted, keep the confirmed order available for retry. A payment still awaiting confirmation must never appear as paid.
- If an offer expires after a timely purchase, use its validity at purchase for checkout review. Evaluate any separate restriction on later use against the requested use.
- If a previously licensed part is muted, identify it as paid but silent in this edit. The original order still accounts for all three payouts.
- A musician can prohibit recuts while allowing a specific initial trim. If any musician prohibits recuts, all three must approve the same initial arrangement before payment. Changing the mix and calling it another original cannot authorize it.
- A studio closing immediately after submitting payment must be able to resume collection by its original reference. If required records become irretrievable, show the confirmed payment and the missing evidence separately. Never request another payment to recover evidence.
- The advertising workflow requires finished distribution permission from everyone. Without it the studio may preview privately, but cannot deliver any copy, even when every musician allows source sharing.

## Requirements *(mandatory)*

### Functional Requirements

#### Independent review and reporting

- **FR-001**: A recipient MUST be able to verify a completed private WAV on a disconnected computer using a previously obtained verifier, campaign brief and trust policy, without signing in or contacting the producer.
- **FR-002**: The verifier MUST show separate findings for reproduced audio, signer recognition, signature validity, campaign and use permissions, and settlement. Each failure or unknown result MUST identify its reason and affected recording or order. An overall pass requires every applicable check to pass.
- **FR-003**: The reviewer MUST supply the expected campaign and intended use independently of the file. The verifier MUST compare them with every applicable signed grant and flag missing or ambiguous terms for human review.
- **FR-004**: The verifier MUST independently reproduce the delivered audio from the included parts and signed arrangement and compare every audio sample. It MUST identify inconsistencies in the source recordings, arrangement or master.
- **FR-005**: The verifier MUST check the successful payment against the expected network, asset, checkout, payer, order, complete ordered grants, recipients and amounts using independently trusted evidence rules. A receipt for another order or an extra, absent or changed payout MUST fail.
- **FR-006**: A reviewer MUST be able to export a PDF offline, even when a name requires escaped Unicode, showing the expected project, reviewed edition, contributors, permissions, payment amounts and reference, dated trust policy and individual findings. The reviewer MUST be able to retrieve the original agreements alongside it. Reports MUST state that signatures and payment cannot establish copyright ownership or the absence of undisclosed samples.

#### Offers, checkout and recovery

- **FR-007**: Each musician MUST be able to issue an authenticated preliminary quote, then separately review and sign a versioned offer binding their exact recording, terms, campaign, authorized editor, allowed edits and handoff, destination, price, order, network, checkout and acceptance deadline. If recuts are prohibited, the offer MUST also bind the approved initial arrangement. Changing any signed field MUST invalidate that approval.
- **FR-008**: Before approval the producer MUST see all three parts, contributors, destinations, terms, prices, total, network and estimated fee. Checkout MUST require an authorized payer and three valid, distinct recordings from three contributors with distinct payout destinations.
- **FR-009**: A single Stellar transaction MUST pay all three agreed XLM amounts or none. It MUST support funding an eligible new musician account with its first payment. Any network fee on a failed order MUST be distinguished from contributor payments.
- **FR-010**: Each order MUST settle at most once across repeated clicks, concurrent submissions, restarts and retries. The studio MUST distinguish pending confirmation, failed payment, confirmed payment with evidence in progress and readiness for offline review.
- **FR-011**: The studio MUST register the payment reference for independent collection before sending. The producer MUST be able to resume evidence collection for a confirmed order without paying again, including after immediate browser closure. Readiness MUST require successful verification of the payment evidence against the signed order.
- **FR-012**: Public payment records MUST exclude private names, agreement text, recordings and private keys. Deliverables MUST exclude private keys. Demonstration materials MUST use cleared recordings, publishable example agreements and identified demo participants.

#### Studio and delivery

- **FR-013**: A producer MUST be able to preview all three waveforms together, control mute, gain, entrance and trim independently, and see which licensed parts contribute to each edition. Report muted and silent parts separately from a silent final mix.
- **FR-014**: Every private edition MUST bind the authorized editor's signature to the purchase, arrangement and exact master. If any grant prohibits recuts, the verifier MUST reject any departure from the approved initial arrangement regardless of edition label. A permitted same-project recut MUST reuse the original payment evidence, preserve the purchase date and distinguish the new edit from the earlier edition.
- **FR-015**: For a fully authorized handoff, the producer MUST be able to export a playable private WAV with the permitted sources, arrangement, readable signed grants and settlement evidence, a matching evidence backup, and a clean listening WAV without private production material. All delivery for the advertisement MUST require unanimous permission to distribute the finished work. Private source delivery, including backup export, MUST additionally require explicit permission from all three contributors for that recipient.
- **FR-016**: The verifier MUST enforce documented format versions, file size and duration limits, reject ambiguous or malformed evidence, and recheck all findings when a backup is supplied. It MUST distinguish unavailable evidence from evidence that contradicts a claim.

### Key Entities

- **Campaign brief** — The client's independent reference for project identity, intended use and delivery recipient.
- **Preliminary quote** — A musician’s authenticated proposed price, destination and terms for one slot. Final payment requires a separate approval of the complete order.
- **Contributor grant** — One musician's signed terms and fixed payment offer for a specific recording and order.
- **Purchase** — The payer's approval of three grants, the agreed payouts, confirmation state and settlement evidence.
- **Edition** — A particular arrangement and master signed by an authorized editor and linked to the original purchase.
- **Production package** — A playable private edition carrying the sources and evidence needed for an independent review.
- **Trust policy** — The reviewer's dated, independently obtained rules for recognizing people and accepting payment evidence.
- **Review report** — The findings for one edition, requested use and trust policy, including unresolved questions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In the first 48 hours of the build, a reviewer on a disconnected second computer can match one real three-recipient checkout to its grants, reject a different order's receipt and detect a one-sample audio change.
- **SC-002**: Exactly one WAV in the identical-sounding pair passes for each brief. The other identifies the conflicting campaign. Switching the expected campaign reverses the result while valid payments still pass.
- **SC-003**: For a real checkout and interrupted confirmation, every completed order pays each musician exactly once. A known invalid last payout stops before submission. A controlled failure during the third transfer leaves all three balances and the settlement marker unchanged. Record these outcomes separately.
- **SC-004**: Both the 15-second master and six-second recut play in two independent ordinary audio players. Two disconnected reviewers reproduce identical audio samples and obtain the same findings for each edition under the same policy.
- **SC-005**: No altered recording, forged grant, unauthorized edit, mismatched receipt, missing trust policy or malformed package in the review set receives an overall pass. Each case identifies the affected check.
- **SC-006**: The exported client report shows the decision, campaign IDs, transaction reference and three payouts for both matching and mismatched briefs.
- **SC-007**: A 90-second demonstration covers one checkout, offline review of two previously completed purchases and report export. Total personal spending on the mainnet demonstration stays below US$20 including acquisition and network costs.

## Assumptions

- The first release serves one studio, three known collaborators and one authorized editor per order. The producer may also be that editor. Collaborators exchange trusted identities and the client brief outside the delivered WAV.
- The demonstration uses original drums, bass and keys, two distinct campaign IDs and two genuine purchases. Each demo order pays 2 XLM per contributor. Team-controlled recipients and earlier purchases are clearly labeled. Repeated judge checkouts use testnet.
- Checkout and initial evidence collection require connectivity. Public payment evidence may arrive minutes after confirmation. A completed package and separately prepared verifier must remain usable offline.
- Scope covers a 15-day build. The 48-hour milestone determines whether independent payment verification is feasible. Exact format limits and proof dependencies belong in the implementation plan. The timing and adoption targets are proposed evaluation goals.
- Public catalogs, recurring royalties, automatic copyright clearance, arbitrary audio effects and guarantees of distributor acceptance are outside this release.
