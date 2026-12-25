# Feature Specification: StemProof 2026 Stellar Capabilities and Dual-Network Platform

**Working Branch**: `main`
**Created**: 2026-12-25
**Status**: Ready for Implementation
**Input**: Merge the unfinished dual-network and payment-recovery plan (`specs/dual-network/plan.md`) with all recommended 2026 Stellar capabilities: quantum-resistant hybrid licensing signatures, USD-pegged stablecoin settlement, label/publisher multiplexed treasury payout routing, campaign-scoped passkey smart accounts with delegated spending, bounded autonomous procurement for the music assistant, confidential negotiated payout amounts with auditor view keys, zero-knowledge private campaign compliance verification, and governed contract fleet upgrades with state continuity.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Crash-Safe Payment Recovery and Pre-Send Durability (Priority: P1)

A producer approves a licensed music checkout on the existing test network, and the browser tab closes or loses connectivity right after broadcast and before the catalog records the sale. When the producer reopens the app—even after recent network transaction history has expired—the system locates the already settled payment using the durable pre-send record and archived proof, registers the sale once, unlocks the lossless originals, and completes offline-verifiable delivery without ever asking the producer to pay again.

**Why this priority**: Preventing double charges and stranded paid purchases is a hard prerequisite before enabling any real-money network or expanding settlement capabilities.

**Independent Test**: Run a controlled purchase where the browser closes immediately after submission, the catalog remains empty, the collector captures the transaction and later restarts, and recent transaction history becomes unavailable. Reopen with the payer's local journal and confirm exactly one send, one sale record, one confirmation notification, unlocked originals, and a passing offline verification report. Also stop the receipt collector before signing and verify zero transactions are sent.

**Acceptance Scenarios**:

1. **Given** a producer reviews a valid quote, **When** the receipt collector is unreachable or refuses registration before signing, **Then** the wallet prompt never opens, zero transactions are submitted, and the user sees a clear retry message.
2. **Given** the receipt job is registered and the single transaction is submitted, **When** the browser closes before recording the order and recent network history later expires, **Then** reopening with the payer's local journal and archived proof completes order creation, original downloads, and edition signing once without a second charge.
3. **Given** a previously sent purchase is wrapped inside a fee-sponsored transaction or reaches the exact expiry time bound, **When** reconciliation runs, **Then** the system inspects the inner payment and exact ledger boundary before declaring a status and never labels a confirmed payment unpaid.
4. **Given** an order fails before confirmation or lacks a durable capture after retention ends, **When** recovery runs, **Then** the system preserves the order reference, explains exactly what is missing, and prevents silent automatic resubmission.

---

### User Story 2 - Isolated Testnet and Mainnet Environments with Explicit Real-Money Consent (Priority: P1)

Producers, musicians, and clients use separate, clearly labeled Testnet and Mainnet web sites backed by isolated databases, file storage, receipt collectors, credentials, and review links. Mainnet starts read-only with real-money writes disabled until every release gate passes. Moving between networks requires explicit confirmation, preserves unsaved work, never carries private tokens or wallet sessions across sites, and rejects any swapped credentials, wallets, orders, listings, backups, or proofs.

**Why this priority**: Mixing test assets with real funds or leaking test entitlements into real deliveries would destroy financial safety and audit trust.

**Independent Test**: Deploy or run two isolated environments side by side with the same external wallet address on both. Attempt to reuse a Testnet listing, session challenge, review link, project backup, receipt job, or settlement proof against Mainnet (and vice versa). Confirm zero foreign writes, payouts, or downloads, verify explicit Mainnet real-money review disclosures before signing, and confirm pausing or rolling back one environment leaves the other and offline verification unaffected.

**Acceptance Scenarios**:

1. **Given** a user visits the Testnet site, **When** they open the network switch control to go to Mainnet, **Then** they must explicitly confirm entry into a separate real-money environment, unsaved work is saved or warns before leaving, and the destination loads disconnected with no private data transferred.
2. **Given** a producer prepares a Mainnet checkout, **When** they review the final approval screen, **Then** the screen displays network, payer, payout destinations, recording prices, per-musician totals, campaign, recipient, rights, UTC validity window, maximum fee, and maximum gross debit, and invalidates approval if any single input changes.
3. **Given** a user tries to use a browser-local demo wallet, test faucet, or fixture key on Mainnet, **When** connecting or signing, **Then** the action is blocked across the interface, wallet layer, and backend.
4. **Given** an automated verifier or client specifies Mainnet-only acceptance, **When** a genuine Testnet delivery is submitted, **Then** the verifier refuses acceptance while preserving the historical Testnet report accurately.
5. **Given** Mainnet writes have not been explicitly enabled, **When** a user visits the Mainnet site, **Then** browsing and independent offline verification work while publishing, payment intents, and signing remain disabled.

---

### User Story 3 - Quantum-Resistant Long-Lived Grants and Editions (Priority: P1)

A musician publishes a recording grant and a producer signs a final commercial edition using hybrid classical and post-quantum signatures so that offline WAV receipts remain tamper-evident decades into the future. Repeat contributors register their post-quantum public key once on-chain with proof-of-possession to keep multi-track checkout payloads compact, while brand-new unfunded musicians can still be onboarded and paid in the same atomic checkout using a deduplicated inline fallback.

**Why this priority**: Commercial music licenses and archived deliverables must stay independently verifiable long after today's backends and classical signature assumptions age out.

**Independent Test**: Register a musician's post-quantum key, execute a 16-recording checkout with hybrid signatures, verify transaction size and execution resources stay well within network limits, repeat with unfunded first-time musicians using inline keys, and verify the resulting delivered WAV offline on a disconnected machine with matching CLI, browser, and SDK verdicts.

**Acceptance Scenarios**:

1. **Given** a musician generates a local post-quantum signing key and binds it with their payout wallet, **When** they register it once with proof-of-possession, **Then** subsequent checkouts reference the compact key identifier rather than resending the full public key.
2. **Given** a brand-new unfunded musician has not registered a key on-chain, **When** a producer licenses their recording in an atomic checkout, **Then** the checkout accepts a deduplicated inline key matching the wallet-bound identifier and creates the musician's account in the same transaction when paid in native currency.
3. **Given** a producer licenses 16 recordings with hybrid signatures in one transaction, **When** cost and size checks run, **Then** both registry-backed and worst-case inline-fallback transactions stay comfortably within network size, CPU, memory, and disk-read ceilings, and evidence manifests stay within strict byte caps by storing large keys and signatures in bounded binary tables.
4. **Given** a delivered WAV has an altered audio sample, mismatched post-quantum signature, or unbound post-quantum key, **When** checked offline, **Then** the verifier reports the exact failing check separately from valid classical signatures and valid payments.

---

### User Story 4 - Stablecoin Licensing Settlement and Label/Publisher Treasury Routing (Priority: P1)

A commercial studio budgets and pays musicians in an approved USD-pegged stablecoin alongside the native currency option, while a label, publisher, or performance-rights organization receives payouts at a single multiplexed contract treasury address that attributes funds to the right catalog track or campaign without deploying a separate wallet per artist.

**Why this priority**: Commercial production teams think in stable USD budgets and frequently pay labels or publishers rather than individual solo wallets.

**Independent Test**: Publish recordings priced in the approved USD-pegged stablecoin (including one routed to a multiplexed treasury destination) and complete an atomic multi-party checkout. Verify every payout settles in the exact declared asset and destination, confirm fresh-account creation rules stay restricted to native currency classic accounts, and confirm offline verification checks the asset and multiplexed destination strictly.

**Acceptance Scenarios**:

1. **Given** a musician publishes a recording priced in the approved stablecoin, **When** a producer reviews and pays, **Then** all line items in that order use the single declared allowlisted settlement asset and never mix currencies silently.
2. **Given** a recording lists a multiplexed treasury destination for a label or publisher, **When** checkout settles, **Then** the payout routes to that contract destination with its routing identifier preserved in the settlement proof and offline report.
3. **Given** a recording targets an unfunded classic account, **When** priced in a stablecoin rather than native currency, **Then** preflight refuses checkout with an actionable funding explanation instead of submitting a failing transaction.
4. **Given** an unapproved token or forged asset identifier is supplied in a quote or proof, **When** validated online or offline, **Then** checkout and verification reject it immediately.

---

### User Story 5 - Campaign-Scoped Passkey Smart Accounts and Delegated Spending (Priority: P2)

A studio lead creates a passkey-backed campaign account with a fixed spending cap, UTC expiration, and approved checkout contract list, then delegates bounded checkout authority to an editor for that campaign. The editor completes authorized checkouts smoothly without browser extensions or access to the studio's primary treasury key, and the lead can revoke the delegate at any time.

**Why this priority**: Removes extension friction for commercial teams and enforces hard financial boundaries on-chain instead of relying only on client-side warnings.

**Independent Test**: Create a campaign account protected by a passkey with a 15-unit cap and expiry, delegate an editor key, complete an authorized 10-unit checkout, verify an 8-unit follow-up checkout fails on-chain due to the cumulative cap, revoke the delegate, verify subsequent calls fail, and confirm the offline verifier accepts the valid delegated checkout proof.

**Acceptance Scenarios**:

1. **Given** a studio lead approves a campaign budget and expiry with a device passkey, **When** a delegated editor submits a checkout within the remaining cap and approved contract list, **Then** settlement succeeds without exposing the primary treasury key.
2. **Given** a checkout would exceed the campaign cap, target an unapproved contract, or execute after expiration, **When** submitted, **Then** the network rejects the authorization atomically with zero funds moved.
3. **Given** a studio lead revokes a delegate or attempts to replay a delegation credential on a different account, **When** authorization runs, **Then** access is denied immediately.
4. **Given** a completed checkout was authorized by a delegated campaign account, **When** inspected offline, **Then** the verifier validates both the delegated authorization and the underlying settlement proof independently.

---

### User Story 6 - Bounded Automated Procurement for Music Supervisor (Priority: P2)

A producer gives the music assistant a natural-language brief with a budget ceiling, duration, mood/tempo targets, and required edit permissions. When the assistant requests licensed assets or processing services, it negotiates automated payment challenges under a delegated spending cap and refuses to accept any delivered master unless independent offline verification returns a passing verdict—while requiring explicit human approval for private offers and legal rights sign-off.

**Why this priority**: Turns the existing music assistant and offline intake checker into a safe, end-to-end automated procurement workflow without granting unrestricted spending or legal authority.

**Independent Test**: Configure a bounded spending session for a campaign, request an automated stem purchase within budget, verify the payment challenge settles once under the delegated cap, confirm a deliberately mismatched or tampered delivery is quarantined when offline verification fails, and confirm the assistant stops and requests human confirmation before accepting a private negotiated offer or changing rights scope.

**Acceptance Scenarios**:

1. **Given** an active delegated spending cap for the music assistant, **When** a payment-gated asset or procurement request returns a payment challenge within policy, **Then** the assistant settles the exact quoted amount once and attaches the settlement proof to the intake request.
2. **Given** a procured audio file arrives from an automated workflow, **When** independent offline verification reports fail or unknown, **Then** the file is held out of the approved delivery queue and the assistant surfaces the specific failing finding.
3. **Given** a request exceeds the spending cap, involves a private negotiated counteroffer, or changes permitted edit rights, **When** the assistant reaches checkout, **Then** execution pauses for explicit human review and signing.

---

### User Story 7 - Confidential Negotiated Deal Amounts with Auditor View Keys (Priority: P2)

A musician and producer finalize a private counteroffer for a high-profile ad campaign where disclosing the exact negotiated payout amount on a public ledger would harm commercial confidentiality. Checkout settles with encrypted balances and transfer amounts while keeping payer and payee accountability intact, and the parties share a scoped view key only inside authorized delivery packages so the client or auditor can verify the exact agreed payout offline.

**Why this priority**: Today private negotiations hide the conversation text but still expose exact negotiated fees on the public ledger; commercial studios need price confidentiality without sacrificing auditability.

**Independent Test**: Complete a private-offer checkout using confidential transfer mode. Inspect the public ledger record to confirm transfer amounts are hidden. Verify the delivered WAV offline with the authorized view key (expect pass with exact reconciled amount), without the view key (expect unknown with missing view-key notice), and with a wrong view key or altered commitment (expect fail).

**Acceptance Scenarios**:

1. **Given** a buyer and musician agree to a confidential private offer, **When** checkout settles, **Then** the ledger records encrypted amount commitments rather than plaintext payout figures while keeping payment atomicity and replay protection.
2. **Given** an authorized client or auditor inspects the delivery with the matching view key, **When** offline verification runs, **Then** it proves the decrypted payout matches the signed private offer and outputs a verified settlement finding.
3. **Given** a reviewer lacks the view key or supplies an invalid key, **When** offline verification runs, **Then** missing key reports unknown and mismatched key or proof reports fail without ever claiming a pass.

---

### User Story 8 - Zero-Knowledge Private Campaign Compliance Verification (Priority: P3)

A brand agency wants to prove to a third-party distributor or rights auditor that a licensed commercial mix satisfied the musician's minimum price floor, permitted edit rights, and the target campaign brief without revealing the negotiated fee, private contract prose, or confidential brand identity. A zero-knowledge compliance proof attached to the delivery establishes those facts on-chain and offline while keeping sensitive commercial terms redacted.

**Why this priority**: Extends StemProof's privacy story beyond hiding amounts on-chain to selectively proving licensing compliance to third parties without disclosing sensitive deal terms.

**Independent Test**: Generate a compliance proof for a valid private license and submit it in checkout and offline verification. Confirm the verifier passes with redacted private fields, then mutate the price below floor, flip a disallowed edit flag, or substitute a wrong campaign commitment and verify both on-chain and offline checks reject the forged proof.

**Acceptance Scenarios**:

1. **Given** a producer submits a private checkout with a compliance proof, **When** the contract validates the order, **Then** it verifies the proof against the committed terms and musician floor without receiving plaintext private terms or brand names.
2. **Given** an external distributor receives a redacted delivery package containing the proof, **When** verified offline against the independently supplied public brief commitment, **Then** the verifier confirms compliance without disclosing negotiated amounts.
3. **Given** a proof is tampered with, reused across orders, or omits a required public input, **When** checked on-chain or offline, **Then** verification fails explicitly.

---

### User Story 9 - Governed Contract Fleet Upgrades and State Continuity (Priority: P3)

When a protocol revision or verified bug fix requires updating the checkout contract fleet, operators execute an explicitly governed atomic upgrade that migrates active state safely while keeping every historical order marker, registered post-quantum key, and prior proof epoch readable and verifiable.

**Why this priority**: Eliminates ad hoc redeployment fragmentation as StemProof evolves across multiple epochs while preserving strict auditability and rollback safety.

**Independent Test**: Deploy a prior contract epoch with settled orders and registered post-quantum keys on a disposable network, run the dry-run and governed atomic upgrade to the new revision, verify all existing orders and keys remain intact, confirm replay rejection still fires on old order IDs, and confirm historical offline proofs continue to pass under their original policy snapshot.

**Acceptance Scenarios**:

1. **Given** an operator initiates a contract upgrade without required governance approval or after a dry-run mismatch, **When** the script executes, **Then** the upgrade aborts with zero state changes.
2. **Given** a governed atomic upgrade completes, **When** historical settled order markers and post-quantum keys are queried, **Then** every prior record remains readable, immutable, and replay-protected.
3. **Given** a client verifies an older delivery created before the upgrade, **When** checked against its original policy snapshot, **Then** the verdict matches the pre-upgrade result exactly.

---

### Edge Cases

- Browser tab or worker killed at every durable boundary: before registration ack, after signing before broadcast, immediately after broadcast, during archive capture, during order insert, during original retrieval, and during edition signing.
- Duplicate clicks, concurrent tabs, two devices preparing quotes for the same payer, 429/5xx RPC responses, out-of-order RPC status, full local disk, and expired worker leases.
- Transaction submitted as a fee-bump wrapper (must locate and verify the inner payment rather than treating it as unpaid).
- Ledger close time equal to the transaction maximum time bound (boundary check must match network rules consistently across client and offline verifier).
- Unfunded classic account receiving a native currency payment vs a stablecoin payment vs a multiplexed treasury contract address.
- 16 distinct recordings in one checkout with hybrid post-quantum signatures (both registered and worst-case inline fallback), duplicate sources, repeated payees, and self-owned zero-price slots.
- Rotated, revoked, malformed, or cross-variant post-quantum keys and signatures; oversized context strings; hex-in-JSON manifest bloat.
- Network-mixing attempts across passphrases, network identifiers, assets, checkout addresses, deployment epochs, trust policies, validators, endpoints, archives, listings, permissions, nonces, sessions, review tokens, backups, receipts, and proofs—including when the same wallet address exists on both networks.
- Compromised or swapped database, storage bucket, or collector credentials; full Testnet collector queue while Mainnet runs; Testnet rollback while Mainnet serves requests.
- Smart-account delegation used past expiry, above cumulative spend cap, on an unlisted contract, after revocation, or replayed onto another smart account.
- Automated music assistant receiving a payment challenge above budget, receiving a tampered or incomplete audio file, or being asked to accept a private offer without human approval.
- Confidential transfer missing its view key (must report unknown, never fail or pass), carrying the wrong view key (must report fail), or carrying an altered commitment proof.
- Zero-knowledge proof missing verifying key pin, reusing a proof across orders, or mismatched public inputs.
- Contract fleet upgrade failing mid-migration (must roll back atomically without corrupting prior order markers or registered keys).
- Archived contract instance, code, or persistent order marker (must never be misinterpreted as an absent payment).
- Standing-grant semantics: unlisting a recording or toggling an application stop switch cannot revoke already-distributed signatures or reverse a settled ledger payment; UI must state this plainly before signing.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST persist a durable pre-send payment intent and register the expected transaction hash with the receipt collector before opening the wallet prompt, and MUST refuse to sign or send if registration or durable local storage fails.
- **FR-002**: System MUST serialize unresolved payment attempts per network and payer across tabs and devices using monotonic state transitions, and MUST never automatically resubmit a signed or ambiguous transaction.
- **FR-003**: System MUST recover an already-settled purchase offline-verifiably when the browser closed before recording the catalog row and recent network history has expired, given a durable capture and the buyer's private inputs, and MUST never require an active listing to deliver an already-settled license.
- **FR-004**: System MUST handle fee-bump wrapped transactions during reconciliation and offline verification by authenticating outer inclusion alongside the exact inner payment, events, payer, and fee payer.
- **FR-005**: System MUST align transaction time-bound expiry checks consistently across client simulation, reconciliation, and offline verification to match ledger acceptance semantics, and MUST require a trusted post-expiry ledger and conclusive absence check before declaring an attempt unpaid.
- **FR-006**: System MUST enforce a single immutable network and deployment epoch identity across every frontend build, backend service, database, object bucket, receipt collector, signer, session challenge, review link, webhook, and backup, failing closed on any mismatch or unrecognized profile.
- **FR-007**: System MUST keep Testnet and Mainnet hosted on separate stable origins with separate databases, private file buckets, collector queues, credentials, and review-signing keys, and MUST separate schema migrations from Testnet-only seed/demo data.
- **FR-008**: System MUST verify read-only environment identity records on database and storage targets before executing migrations, seeds, pruning, job claims, or webhook dispatches.
- **FR-009**: System MUST restrict browser-local demo wallets, automatic test funding, and fixture keys strictly to Testnet and block them inside both UI and underlying wallet/backend operations on Mainnet.
- **FR-010**: System MUST split checkout into prepare, review, and submit stages using integer smallest-unit arithmetic and explicit per-network fee policies (inclusion, resource, combined fee, reserve, liabilities, sponsorship, max gross debit), invalidating approval whenever any reviewed field changes.
- **FR-011**: System MUST require explicit user confirmation before entering Mainnet, preserve unsaved drafts on network switching, navigate cleanly with no transferred credentials or private state, and start Mainnet disconnected with writes disabled until release gates pass.
- **FR-012**: System MUST require verified recoverable backup of private inputs before Mainnet broadcast and MUST require independently verified settlement before granting Mainnet original access or emitting confirmed payment events.
- **FR-013**: System MUST support scoped, single-use, domain-bound message challenges incorporating origin, network, deployment, wallet, action, resource/payload digest, nonce identifier, nonce, and expiry, moving signature-bearing payloads out of URL query strings.
- **FR-014**: System MUST support automated Mainnet promotion strictly via explicit manual approval with dry-run defaults, separate deployment credentials, and independent rollback without changing stable hostnames or pointing Mainnet at Testnet.
- **FR-015**: System MUST enforce per-environment readiness states (read, publish, checkout, recovery), pilot allowlists, and atomic per-order, fee, daily, and aggregate exposure caps.
- **FR-016**: System MUST surface verified network, epoch, checkout, asset, policy fingerprint, transaction hash, ledger, close time, and transfers consistently across browser, offline HTML, CLI, PDF, SDK, intake, and webhooks, and support an explicit expected-network / Mainnet-only verification flag.
- **FR-017**: System MUST prove representative public-ledger proof extraction capacity and worst-case protocol bounds before enabling Mainnet deployments, keeping proof, evidence, WAV, manifest, and review sizes within documented limits.
- **FR-018**: System MUST support hybrid classical and NIST-standardized post-quantum signatures (security category 2, domain-separated context strings) on recording grants, private offers, and commercial editions, keeping classical wallet payout binding intact.
- **FR-019**: System MUST provide an immutable, owner-authenticated, proof-of-possession post-quantum key registry on-chain supporting safe key rotation via content-addressed key identifiers, plus a deduplicated inline-key fallback for unfunded first-time musicians.
- **FR-020**: System MUST generate and verify post-quantum signatures using the exact same audited algorithm implementation across on-chain checks, browser signing, native CLI, browser verifier, and offline SDK, storing large keys and signatures in bounded binary evidence tables so JSON manifests remain within strict size limits.
- **FR-021**: System MUST encrypt locally stored post-quantum private keys at rest with passphrase-protected exportable backup and bind each key to the musician's wallet via a one-time signed binding certificate.
- **FR-022**: System MUST enforce automated resource-budget checks for 1, 2, 3, 4, 8, and 16-license hybrid checkouts (both registry-backed and worst-case inline fallback) against network transaction size, CPU, memory, and disk-read ceilings.
- **FR-023**: System MUST support licensing and atomic checkout settlement in an allowlisted USD-pegged stablecoin alongside native currency, forbidding mixed currencies inside a single order and rejecting unapproved assets.
- **FR-024**: System MUST restrict automatic fresh-account creation checks to native-currency payouts targeting classic accounts and refuse underfunded non-native payouts to non-existent accounts prior to signing.
- **FR-025**: System MUST allow recordings and checkouts to route payouts to validated multiplexed contract treasury destinations (for labels, publishers, or rights organizations), preserving the destination routing identifier in settlement proofs and offline reports.
- **FR-026**: System MUST allow studios to create campaign-scoped passkey smart accounts enforcing on-chain cumulative budget caps, UTC expiry windows, and allowlisted target contracts.
- **FR-027**: System MUST support revocable, address-bound delegated authorization on campaign smart accounts so editors can execute approved checkouts without holding primary treasury keys, preventing cross-account replay.
- **FR-028**: System MUST verify delegated smart-account authorization proofs offline alongside classic single-signature transaction envelopes in the shared verifier.
- **FR-029**: System MUST support standardized HTTP payment-challenge procurement flows for the music assistant under delegated campaign spending caps, settling each approved challenge exactly once with bounded retries and idempotency keys.
- **FR-030**: System MUST automatically hold any asset procured through an automated workflow unless independent offline verification returns a passing verdict, surfacing exact failing or unknown findings.
- **FR-031**: System MUST pause automated procurement and require explicit human approval before executing private negotiated counteroffers, exceeding campaign spending caps, or altering licensed edit rights.
- **FR-032**: System MUST support optional confidential settlement mode for private negotiated offers so transfer amounts and balances remain encrypted on the public ledger while preserving payout atomicity, account accountability, and replay protection.
- **FR-033**: System MUST bind confidential view keys exclusively to authorized delivery packages and offline verification inputs, reporting unknown when a required view key is absent and fail when a key or commitment proof is invalid.
- **FR-034**: System MUST support optional zero-knowledge compliance proofs for private commercial terms proving price-floor satisfaction, permitted edit rights, and campaign-brief commitment match without disclosing plaintext negotiated fees or brand identities on-chain or to redacted third-party auditors.
- **FR-035**: System MUST pin zero-knowledge verifying keys explicitly inside deployment policies and reject forged, replayed, or public-input-mismatched proofs both on-chain and offline.
- **FR-036**: System MUST provide a governed, atomic contract fleet upgrade and state migration path that requires explicit operator approval, dry-run verification, and preserves all historical order markers and registered post-quantum keys intact.
- **FR-037**: System MUST preserve independent offline verification of all historical epochs against their original dated policy snapshots and validator sets even after subsequent upgrades.
- **FR-038**: System MUST maintain complete negative test coverage across network mixing, payment interruption, environment isolation, quantum signature tampering, stablecoin/routing mismatch, delegation abuse, agent guardrail breach, missing/wrong view keys, forged zero-knowledge proofs, and aborted migrations.
- **FR-039**: System MUST preserve the existing Testnet guided two-master comparison demo, historical fixtures, and offline-only standalone verifier behavior with zero required network calls during offline review.
- **FR-040**: System MUST disclose clearly before signing that unlisting a stem or pausing the app cannot recall distributed signatures or reverse ledger payments, and that cryptographic verification does not constitute legal copyright advice.
- **FR-041**: System MUST maintain clean rendered responsiveness across 320, 390, 768, and 1440 px viewports in both light and dark themes with keyboard accessibility, screen-reader labels, contrast, and unclipped payout addresses and fees.
- **FR-042**: System MUST track operational health per network and epoch (head lag, policy/TTL margin, registration failures, pending age vs retention, archive lag, queue depth, lease conflicts, proof sizes, verification errors, fee deviations, and access denials) using redacted opaque identifiers.
- **FR-043**: System MUST publish clear retention, backup, and user recovery obligations for captured and uncaptured jobs, keeping paid and disputed records recoverable throughout the committed retention interval.
- **FR-044**: System MUST keep all automated scripts, demo tools, and fixture generators pinned to Testnet unless explicitly invoked through the protected manual Mainnet workflow, failing closed against accidental public-network inputs.
- **FR-045**: System MUST enforce Gate A (Testnet recovery release) before splitting environments, and Gates B through F (isolated environments, read-only public audit, controlled deployment, controlled purchase, general availability) before opening Mainnet writes to the public.

### Key Entities

- **Network Environment**: Immutable configuration defining network identity (Testnet or Mainnet), origin, allowed wallets, fee policy, explorer links, and readiness flags.
- **Deployment Epoch**: Immutable contract deployment record linking network, contract identifier, executable fingerprint, settlement asset allowlist, supported capabilities (PQ, stablecoin, multiplexed routing, confidential, ZK, upgrades), first ledger, and status (active or recovery-only).
- **Trust Policy Snapshot**: Dated, independently distributed verification policy binding validator set, deployment epoch, ledger coverage range, post-quantum policy, asset allowlist, confidential token pin, and zero-knowledge verifying key pin.
- **Checkout Intent & Payment Journal**: Monotonic local and server record tracking payer, order ID, order digest, expected transaction hash, sequence, bounds, backup confirmation, receipt job status, and reconciliation state.
- **Post-Quantum Key Binding**: Content-addressed post-quantum public key linked to a payout account via wallet-signed binding certificate and reverse proof-of-possession, supporting safe immutable key rotation.
- **Multi-Asset Settlement Policy**: Allowlist of approved settlement assets (native currency and USD-pegged stablecoin) with exact smallest-unit decimal precision and onboarding rules per asset type.
- **Multiplexed Treasury Destination**: Validated payout address representing either a classic individual account or a contract treasury destination carrying a routing identifier for labels, publishers, or rights organizations.
- **Delegated Campaign Account**: Passkey-controlled campaign account storing cumulative spend cap, UTC expiry, allowed target contracts, and revocable address-bound editor/agent delegates.
- **Agent Spending Policy**: Bounded procurement rule linking the music assistant to a delegated campaign account, maximum price per item/order, required edit rights, and mandatory offline-verification acceptance gate.
- **Confidential View Key Grant**: Scoped decryption capability attached only to authorized delivery packages and auditors, enabling offline verification of encrypted private-offer payouts.
- **Zero-Knowledge Compliance Proof**: Succinct cryptographic proof asserting private deal compliance with musician floor, permitted edit flags, and campaign commitment without revealing plaintext commercial terms.
- **Offline Evidence Package**: Playable WAV and/or detached sidecar containing manifest, authorized sources, grants, signatures, bounded binary cryptographic tables (PQ keys/sigs, confidential proofs/view-key metadata, ZK proofs), and authenticated settlement proof.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of simulated interruption tests (tab close before order insert, collector restart, expired recent RPC history) recover the settled purchase exactly once with zero duplicate sends, zero duplicate sales, and exit-0 offline verification when durable capture and private inputs exist.
- **SC-002**: 100% of network-mixing and credential-swap negative tests (across Testnet/Mainnet origins, wallets, nonces, sessions, review links, backups, buckets, databases, collectors, and proofs) fail closed with zero foreign writes, payouts, or data leaks.
- **SC-003**: Stopping, saturating, or rolling back one environment produces 0% downtime and 0% error leakage on the other environment and on standalone offline verification.
- **SC-004**: 16-license hybrid classical + post-quantum checkouts stay below 50% of network transaction size limits with registered keys (~63 KB vs 132 KB) and below 65% in worst-case all-inline unfunded onboarding (~84 KB vs 132 KB), while JSON manifests remain under 128 KiB.
- **SC-005**: 100% of native CLI, browser verifier, and embedded SDK verification runs produce identical verdicts and reason codes across classic, hybrid PQ, stablecoin, multiplexed treasury, delegated smart-account, confidential, and ZK test matrices.
- **SC-006**: 100% of fresh-account payout tests succeed for qualifying native-currency classic accounts and fail closed in preflight for underfunded stablecoin payouts to non-existent accounts.
- **SC-007**: 100% of smart-account policy boundary tests (over-cap, expired, wrong contract, revoked delegate, cross-account replay) reject atomically with zero balance change.
- **SC-008**: 100% of automated procurement tests quarantine failed or unknown offline verification results, settle valid challenges exactly once, and halt for human approval on private offers or rights changes.
- **SC-009**: Public ledger inspection of confidential private-offer settlements reveals zero plaintext payout amounts, while authorized offline checks with the matching view key achieve 100% payout reconciliation, missing keys return unknown, and wrong keys return fail.
- **SC-010**: 100% of valid zero-knowledge private compliance proofs verify without exposing negotiated fees or brand identity, and 100% of mutated-floor, altered-rights, wrong-brief, or replayed proofs fail on-chain and offline.
- **SC-011**: Governed contract fleet upgrade rehearsals retain 100% of prior settled order markers, registered post-quantum keys, replay protection, and historical offline proof validity across pre- and post-upgrade epochs.
- **SC-012**: Clean-checkout automated build, typecheck, lint, unit, contract, parity, browser, security, and local demo checks pass with zero skipped required checks and zero regressions to the existing Testnet two-master guided demo.
- **SC-013**: All critical user journeys pass visual and accessibility review across 320, 390, 768, and 1440 px viewports in light and dark themes with zero clipped addresses, obscured fees, or broken focus traps.

## Assumptions

- **Release gating**: Gate A (Testnet payment recovery) completes and ships before splitting Testnet and Mainnet environments. Mainnet writes remain disabled until Gates B–F pass with explicit operator approval and budget authorization.
- **Phased Mainnet enablement**: Initial Mainnet launch uses reviewed classic account signing and native currency (per the original dual-network safety baseline); stablecoin settlement, multiplexed treasury routing, passkey smart accounts, automated agent rails, confidential tokens, ZK compliance proofs, and governed fleet upgrades activate incrementally per epoch only after their individual audit and resource-budget gates pass.
- **Existing production data safety**: The existing Testnet database and historical fixtures remain intact; all schema changes are strictly additive, and zero destructive operations run against live data.
- **No external third-party custody assumptions**: Post-quantum signing uses locally generated, passphrase-backed encrypted keys bound to the user's wallet until browser wallets ship native post-quantum signing support.
- **No legal-advice overstatement**: Signatures, confidential proofs, and ZK proofs confirm cryptographic authorization, payment settlement, and policy compliance only; they do not establish legal copyright ownership or detect uncleared third-party samples inside source audio.
- **Public budget ceiling**: No Mainnet funds are spent without an explicitly approved cost ceiling covering reserves, fees, deployment, rent, maintenance, planned payouts, and hosting plans permitting commercial activity.
- **Preservation of existing plans**: The original `specs/dual-network/plan.md` remains in the repository as historical reference and is absorbed and superseded by this unified specification and plan.
- **No cross-chain bridges or RWA yield assets**: Out of scope by design because they do not address music licensing, settlement proof, or offline verification needs.
