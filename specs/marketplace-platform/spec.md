# Feature Specification: StemProof Music Marketplace and Production Platform

**Working Branch**: `main`
**Created**: 2026-12-18
**Status**: Implemented planning snapshot; task checklist complete
**Input**: Expand StemProof's Standing Grants foundation into a full self-serve music licensing marketplace and production platform with self-owned stem licensing, non-destructive mixing, instant judge Testnet wallet, marketplace discovery, intelligent musical and legal compatibility, musician earnings dashboard, protected lossless originals with public previews, producer workspace with saved projects and version history, private client review links, and production-quality audio support.

> This specification records the 18 December 2026 implementation scope. See the [current rehearsal](quickstart.md) and [service guide](../../apps/workspace-service/README.md) for operating behavior; verify deployment profiles in [release records](../../docs/release/deployments.md).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Self-Owned Stems, Non-Destructive Mixing, and Instant Judge Wallet (Priority: P1)

A producer or musician opens the Studio, optionally connects an existing Stellar wallet or activates a one-click auto-funded temporary Testnet wallet, combines their own published or uploaded stem alongside external catalog stems in a three-part mix, swaps individual stems without losing edits on the other tracks, and settles payment to the external contributors in a single transaction.

**Why this priority**: Currently, a user who publishes a stem cannot license a mix containing their own stem with the same wallet, swapping a stem resets all edits across the mix, and visitors without a funded browser extension cannot complete a live Testnet purchase. Fixing these three blockers makes the core Publish-to-Studio-to-Checkout loop usable end-to-end by one person.

**Independent Test**: Connect or activate the one-click Testnet wallet, publish a drum stem, open Studio with that drum stem plus two paid external stems, edit bass gain and keys trim, swap the keys stem for another keys recording, confirm the bass gain and drum edits remain intact, and complete checkout paying only the external musicians while binding all three signed grants and sources into the settled order.

**Acceptance Scenarios**:

1. **Given** a producer includes one self-owned stem (same payout account as the buyer) and two external paid stems in a mix, **When** they review and submit checkout, **Then** the checkout completes in one transaction that pays each external musician at least their minimum price, requires zero self-payment transfer for the self-owned slot, and binds all three stems and signed grants into the license order.
2. **Given** a producer has adjusted trim, entrance offset, gain, or mute across three tracks in Studio, **When** they replace one slot with a different catalog stem, **Then** the other two tracks retain their exact edit settings while only the replaced slot resets to default or matching valid bounds.
3. **Given** a first-time visitor or judge has no Stellar wallet extension installed, **When** they choose the one-click Testnet wallet option in Studio or Publish, **Then** a funded single-account Testnet wallet is provisioned automatically so they can sign a standing grant, purchase a mix, and inspect real Testnet transactions without installing external extensions.

---

### User Story 2 - Music Marketplace and Discovery Experience (Priority: P1)

A producer explores the StemProof Marketplace to discover original stems before purchasing, filtering recordings by instrument, genre, tempo (BPM), musical key, price ceiling, and licensing permissions, auditioning stems inline, inspecting musician profiles and catalogs, saving favorites and collections, and sending chosen stems straight into their matching Studio slot.

**Why this priority**: Turning raw slot dropdowns into a real discovery experience gives musicians and producers a compelling reason to browse, audition, and assemble soundtracks before entering checkout.

**Independent Test**: Open the Marketplace, filter bass stems by genre, BPM range, musical key, maximum price, and permitted edits (such as recut allowed), play an inline audition preview, open the musician's profile page to view their catalog, save two stems to Favorites and a named collection, and click Add to Studio to load a stem into its corresponding slot.

**Acceptance Scenarios**:

1. **Given** active stems exist across Drums, Bass, and Keys with metadata, **When** a producer filters by instrument, genre, BPM range, musical key, maximum price, or required licensing permissions, **Then** only matching active stems appear with their price, tempo, key, genre, and permission badges.
2. **Given** a producer finds an interesting stem card or musician profile, **When** they click play, **Then** an audition preview plays directly inside the Marketplace without navigating away or requiring a purchase.
3. **Given** a producer saves stems to Favorites or a personal collection and clicks Add to Studio on a stem, **When** Studio opens, **Then** the selected stem is loaded into its matching instrument slot and their saved Favorites and collections persist across browser reloads.

---

### User Story 3 - Intelligent Musical and Legal Compatibility (Priority: P1)

When a producer selects stems or edits a mix in Studio, StemProof analyzes tempo, musical key, energy, and signed permission rules locally to recommend matching companion stems across the other instrument slots, and immediately proposes a compatible one-click replacement whenever an edit conflicts with a stem's signed legal permissions.

**Why this priority**: Combining musical harmony/tempo matching with cryptographic license compatibility creates a distinct product capability that no conventional sample marketplace or blockchain payment tool offers.

**Independent Test**: Upload a new stem on Publish and verify local audio analysis pre-fills suggested BPM, musical key, and energy (with manual override available); then in Studio select a gain-locked bass stem, raise the bass gain slider to trigger a legal permission conflict, and click the one-click Swap button on the top recommended legally and musically compatible bass stem while verifying the drums and keys edits remain intact.

**Acceptance Scenarios**:

1. **Given** a musician uploads an audio file on Publish, **When** local analysis finishes, **Then** estimated BPM, musical key, duration, and energy are pre-populated for review and optional manual adjustment before signing and publishing.
2. **Given** a producer has selected one or two stems in Studio, **When** viewing companion recommendations for the remaining slots, **Then** candidate stems are ranked with a clear compatibility percentage and plain-language reasons covering tempo match, harmonic key compatibility, and permitted edits.
3. **Given** a producer performs an edit in Studio that violates a selected stem's signed permissions (such as gain on a gain-locked stem), **When** StemProof detects the legal conflict, **Then** it highlights the conflict alongside ranked compatible replacements that permit that edit and offer the highest musical match, allowing a one-click swap that preserves the other tracks' settings.

---

### User Story 4 - Musician Earnings and Listing Dashboard (Priority: P1)

A musician opens their Dashboard with their connected or session wallet to inspect total XLM earned, best-selling recordings, individual sales history with verifiable Stellar transaction links and receipt details, active vs. unlisted listings, and tools to unlist expired or retired stems or publish revised terms while leaving all previously sold licenses intact.

**Why this priority**: Musicians need visibility into passive earnings, proof of every payout, and lifecycle control over their catalog without ever invalidating licenses buyers already paid for.

**Independent Test**: Publish a stem with Musician Wallet A, purchase a mix containing that stem from Producer Wallet B, open the Musician Dashboard under Wallet A, confirm total earnings and the new sale row with its Stellar transaction link appear, unlist the stem from future sales, confirm it disappears from public Marketplace checkout for new buyers, and verify the previously purchased WAV from Wallet B still passes offline verification.

**Acceptance Scenarios**:

1. **Given** a musician's stems have been included in settled purchases, **When** the musician opens their Dashboard, **Then** they see total XLM earned, sales counts per stem, best-selling recordings, and chronological sales rows linking to each Stellar transaction.
2. **Given** an active listing belongs to the connected musician wallet, **When** the musician signs an unlist action, **Then** the listing is removed from public Marketplace discovery and blocked from new checkouts while remaining linked in historical order records.
3. **Given** a musician wants to change price or permissions on an existing stem, **When** they publish updated terms as a replacement listing, **Then** the new listing goes live for future buyers while prior purchases referencing the original signed grant continue passing offline verification without alteration.

---

### User Story 5 - Protected Lossless Originals and Public Previews (Priority: P1)

When a musician publishes a stem, StemProof stores the lossless full-quality original privately and generates a protected audition preview copy for public Marketplace browsing and pre-purchase Studio mixing; full-quality lossless originals are released only to the publishing musician or to a buyer with a verified settled Stellar transaction for that order, ensuring the delivered licensed WAV is rendered and signed from lossless masters.

**Why this priority**: Musicians will not upload commercial stems if anyone can download full-quality lossless audio without paying, and Stellar settlement must gate real asset delivery rather than operating on an honor system.

**Independent Test**: Publish a stem, request its public preview endpoint anonymously and confirm a valid playable preview returns; attempt to fetch its lossless original endpoint without a settled order or publisher signature and confirm access is denied; settle a checkout containing that stem on Stellar Testnet and confirm Studio automatically retrieves the lossless original and renders a signed WAV whose audio passes bit-exact offline verification.

**Acceptance Scenarios**:

1. **Given** a stem is published to the catalog, **When** an unauthenticated visitor or unpaid Studio session plays or mixes that stem, **Then** only the protected preview audio is served and unauthenticated requests for the lossless original are denied.
2. **Given** a buyer settles an order on Stellar for a mix containing paid stems, **When** Studio prepares the final signed delivery after settlement confirmation, **Then** the service verifies on-chain settlement for that buyer and order before releasing the lossless originals, and Studio renders and signs the final WAV from those lossless sources.
3. **Given** the publishing musician is authenticated with their payout wallet, **When** they request their own original stem from their Dashboard or Studio, **Then** access is granted without requiring a purchase.

---

### User Story 6 - Producer Workspace: Saved Projects, Version History, and Library (Priority: P2)

A producer works across ongoing client campaigns with automatic draft persistence, named saved projects, multiple mix versions per campaign, version history with restore and side-by-side metadata comparison, project duplication, a library of purchased licenses with expiration reminders, and one-click additional licensing for new campaigns or extended dates.

**Why this priority**: Commercial producers manage recurring client work and multiple cutdowns; automatic recovery, version tracking, and re-licensing turn a single transaction tool into an everyday workspace.

**Independent Test**: Create a named project in Studio, adjust mix settings, reload the browser and verify automatic draft recovery restores the project; save two named mix versions, duplicate the project for a second campaign, open the Purchased Library to view an active license with its expiration window, and start an additional campaign purchase reusing the same three stems with one click.

**Acceptance Scenarios**:

1. **Given** a producer edits a mix or brief in Studio, **When** the page reloads or closes unexpectedly, **Then** the latest unsaved changes and named project state recover automatically.
2. **Given** a producer saves multiple mix versions under a project, **When** they open Version History, **Then** they can inspect timestamps and mix parameters, restore an earlier version, or duplicate the project into a new campaign draft.
3. **Given** a producer has completed purchases in their Purchased Library, **When** a license window nears expiration or a client requests a new campaign, **Then** clear expiration status reminders are shown alongside a one-click action to initiate a new purchase for the extended dates or new campaign.

---

### User Story 7 - Private Client Review Links (Priority: P2)

A producer generates a private, expiring, revocable review link for one or more mix versions of a project so an external client can open the link without creating an account or installing a wallet, listen and compare versions, leave timestamped feedback comments, approve a version or request changes, verify authorized licensing evidence, and download approved deliverables and offline verification files.

**Why this priority**: Clients and ad agencies rarely have crypto wallets or studio accounts; a zero-account private review link bridges Studio delivery and offline verification cleanly while gathering concrete approval records.

**Independent Test**: Generate a review link from Studio containing two mix versions, open the link in a clean unauthenticated browser context, switch between version 1 and version 2 during playback, post a timestamped comment at 0:04, submit an approval decision, verify the licensed deliverable and offline verification kit can be downloaded when authorized, and then revoke the link from Studio and confirm subsequent access is denied.

**Acceptance Scenarios**:

1. **Given** a producer shares a private review link containing one or more mix versions, **When** a client opens the link with zero account or wallet, **Then** they can play and compare the shared versions and post timestamped feedback comments.
2. **Given** the client selects a version on the review page, **When** they submit an Approval or Request Changes decision, **Then** the status and timestamped comments appear on the producer's project workspace.
3. **Given** a version is backed by a settled license and deliverable permission is enabled on the link, **When** the client views verification details or downloads deliverables, **Then** they can inspect the verified licensing status and download the authorized WAV and offline review kit; revoking or expiring the link immediately blocks future access.

---

### User Story 8 - Production-Quality Audio Support (Priority: P2)

Musicians and producers can publish and license commercial-length stems and mixes up to 120 seconds at lossless 48 kHz 16-bit PCM, import common audio formats (WAV, FLAC, AIFF, MP3, OGG) with automatic canonical normalization, and view real-time peak level, integrated loudness, and clipping warnings while keeping deterministic offline audio verification exact.

**Why this priority**: Raising the audio ceiling from 30 seconds to 120 seconds and accepting standard production audio formats removes real-world studio friction for 30s/60s/90s/120s broadcast and commercial campaigns.

**Independent Test**: Import a 45-second stereo 44.1 kHz FLAC or WAV file on Publish, observe automatic canonical lossless conversion with peak/loudness readout, publish it, mix a 60-second arrangement in Studio with real-time level metering, settle on Testnet, export the licensed 60-second WAV, and verify all 6 checks pass offline in both the browser verifier and native CLI.

**Acceptance Scenarios**:

1. **Given** a musician or producer uploads a WAV, FLAC, AIFF, MP3, or OGG file up to 120 seconds, **When** normalization completes, **Then** it is converted deterministically to canonical 48 kHz 16-bit mono PCM (passing already-canonical WAVs through bit-for-bit unchanged) with peak dBFS, loudness, and clipping warnings displayed.
2. **Given** a 60-second or 120-second arrangement is mixed and settled, **When** the exported licensed WAV is checked in the offline verifier, **Then** sample-exact mix reproduction and all cryptographic checks complete deterministically and pass without timeout or truncation.

---

### Edge Cases

- **Self-owned wash-order prevention:** If a producer tries to select their own wallet as the payee for all three slots (`0 paid external musicians`), checkout must be blocked because every settled order must pay at least one external musician and have a positive total XLM amount.
- **Unlisting mid-checkout:** If a musician unlists a stem after a producer already loaded it into Studio but before checkout settles, checkout submission and order recording must reject the unlisted stem cleanly with an actionable prompt to pick a replacement, while all previously settled orders remain downloadable and verifiable offline.
- **Preview vs. original tampering:** If an original lossless file in storage fails digest verification against the signed `source` hash on download or rendering, delivery must fail closed rather than embedding mismatched audio into a licensed WAV.
- **Small catalog / sparse compatibility matches:** When few stems exist in a slot or none share an exact BPM/key, the compatibility engine must degrade gracefully with transparent partial-match scoring and clear permission status rather than hiding stems or inventing false 98% scores.
- **Revoked or expired client review links:** Opening a revoked, expired, or unknown review link must fail closed with no audio streaming, comment access, or deliverable downloads, and without leaking project existence details.
- **Long-form audio browser memory bounds:** Decoding and normalizing files up to 120 seconds (or rejecting oversized uploads over 128 MiB / 120s cleanly) must not crash browser tabs or exceed backend upload limits.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow a buyer to include one or two self-owned stems (where payout wallet matches the buyer wallet, with zero self-transfer) alongside at least one paid external stem in a three-stem checkout while binding all three sources and signed standing grants in the settled order.
- **FR-002**: System MUST preserve track edits (trim, entrance offset, gain, mute) on untouched slots whenever a producer swaps a stem in another slot, clamping or resetting only the replaced slot when needed.
- **FR-003**: System MUST provide a one-click auto-funded single-account Testnet wallet option in Studio, Publish, and Musician Dashboard alongside external Stellar wallet connections.
- **FR-004**: System MUST provide a browsable Music Marketplace supporting filtering by instrument slot, genre, BPM range, musical key, maximum price, licensing permissions, and text search, plus inline audio preview playback.
- **FR-005**: System MUST support saving favorite stems and custom collections locally per browser workspace and loading any Marketplace stem directly into its matching Studio slot.
- **FR-006**: System MUST provide public Musician Profile views listing a musician's display info and published active stems.
- **FR-007**: System MUST analyze uploaded audio locally on Publish to estimate BPM, musical key, duration, and energy, allowing the musician to confirm or override those attributes before signing and publishing.
- **FR-008**: System MUST compute deterministic musical and legal compatibility scores for candidate stems relative to the active mix and edit state, explaining tempo, key, and permission fit clearly.
- **FR-009**: System MUST detect whenever an active Studio mix edit violates a selected stem's signed permissions and display ranked legally and musically compatible replacements with a one-click swap that preserves the rest of the mix.
- **FR-010**: System MUST provide a Musician Dashboard displaying total XLM earned, per-stem sales counts and revenue, best-selling recordings, sales history with verifiable Stellar transaction links, and active vs. unlisted listings.
- **FR-011**: System MUST allow a wallet-authenticated musician to unlist an active stem from future sales and publish a replacement listing with updated terms while preserving validity and deliverable access for all prior settled licenses.
- **FR-012**: System MUST generate and serve a protected public preview copy for Marketplace auditioning and pre-purchase Studio mixing while restricting full-quality lossless originals to the publishing musician or buyers with verified on-chain settlement for an order containing that stem.
- **FR-013**: System MUST automatically retrieve verified lossless originals after checkout settlement to render, sign, and export the final licensed WAV.
- **FR-014**: System MUST automatically persist the active Studio draft locally and restore it across page reloads.
- **FR-015**: System MUST support named saved projects, multiple mix versions per campaign, version history restore/compare, and project duplication in the Producer workspace.
- **FR-016**: System MUST maintain a Purchased Music Library displaying past orders, signed license windows, clear expiration reminders, and one-click re-licensing for new campaigns or extended dates.
- **FR-017**: System MUST allow producers to create private, expiring, revocable Client Review Links scoped to selected project mix versions.
- **FR-018**: System MUST allow unauthenticated clients with a valid review link to stream and compare shared mix versions, leave timestamped feedback comments, submit an approval or change request, and download authorized deliverables and offline verification files.
- **FR-019**: System MUST support canonical 48 kHz 16-bit mono PCM stems and mixes up to 120 seconds across audio conversion, mixing, packaging, on-chain settlement, and offline verification.
- **FR-020**: System MUST decode common audio formats (WAV, FLAC, AIFF, MP3, OGG) into canonical lossless 48 kHz 16-bit mono PCM on Publish while keeping already-canonical WAV bytes bit-identical and displaying peak/loudness levels and clipping warnings.
- **FR-021**: System MUST keep all six offline verification checks fail-closed against independent campaign briefs and trust policies without requiring an active internet connection or marketplace account.
- **FR-022**: System MUST use strictly additive storage schema changes so no existing database tables or persisted records are dropped or lost.
- **FR-023**: System MUST authenticate wallet-scoped write actions (such as unlisting a stem, updating a musician profile, retrieving publisher originals, or managing review links) using single-use signed wallet challenges without introducing a separate password-based account system.
- **FR-024**: System MUST distinguish preview-only unpurchased mixes from settled lossless deliverables so no unverified or unpaid mix can be exported as a signed licensed WAV.

### Key Entities

- **Stem Listing**: A published instrument recording (Drums, Bass, or Keys) containing musical metadata (title, artist, genre, BPM, musical key, energy, tags), preview and private original references, active/unlisted status, optional replacement reference, and its immutable Standing License Grant.
- **Standing License Grant**: A musician-signed commitment binding stem audio digest, slot, musician key, payout wallet, minimum XLM price, allowed edit permission bitmask, use code, license validity window, and verbatim agreement digest.
- **Compatibility Profile**: Derived and confirmed musical attributes (BPM, musical key, RMS energy, frame count) paired with signed permission flags used to compute musical and legal fit across stems.
- **Musician Profile**: Public creator record keyed by Stellar payout address with display name, bio, specialty genres, and aggregated catalog/sales metrics.
- **License Order**: A settled three-stem purchase binding payer wallet, unique order ID, transaction hash, ledger number, per-slot payout records, campaign metadata, and verifiable archive proof.
- **Producer Project & Mix Version**: Workspace records storing campaign brief settings, selected stem IDs, arrangement recipes, timestamps, and named version snapshots.
- **Favorite & Collection**: Locally persisted producer bookmark lists organizing discovered Marketplace stems for reuse in Studio.
- **Client Review Link, Version & Comment**: Capability-token-protected review session containing shared mix previews, optional authorized license summary and deliverable access, expiration/revocation state, client approval status, and timestamped feedback notes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A first-time visitor or judge using the one-click Testnet wallet can publish a stem, mix it with two catalog stems, complete one atomic Testnet purchase, and observe confirmed payouts in under 2 minutes without installing a browser extension.
- **SC-002**: Producers can browse, filter, and audition Marketplace stems with inline playback starting in under 1 second for cached/warm preview audio and add any stem to Studio in 1 click without losing edits on the other two slots.
- **SC-003**: Triggering a locked-permission edit in Studio surfaces ranked compatible replacements immediately and resolves the conflict in 1 click while preserving 100% of untouched track edits.
- **SC-004**: 100% of unauthenticated or unpaid requests for lossless stem originals are denied, while 100% of settled buyers and publishing musicians retrieve verified lossless audio that passes sample-exact offline verification.
- **SC-005**: Unlisting a stem blocks 100% of new checkout attempts against that stem while 100% of previously settled licenses referencing that stem continue passing offline verification.
- **SC-006**: Musicians viewing their Dashboard see accurate total earnings, sales counts, and clickable Stellar transaction references matching settled ledger payouts with zero discrepancies.
- **SC-007**: Producers can reload Studio mid-edit with 100% automatic recovery of their active mix and brief, and restore any saved project version cleanly.
- **SC-008**: An unauthenticated client opening a valid review link can listen to multiple mix versions, submit a timestamped comment and approval decision, and download authorized deliverables with 0 accounts or wallets; revoking the link denies subsequent access immediately.
- **SC-009**: Canonical mixes up to 120 seconds exported from imported WAV, FLAC, AIFF, MP3, or OGG stems pass all 6 offline verification checks deterministically in both the browser verifier and native CLI.

## Assumptions

- Stellar Testnet remains the active demonstration and settlement network for hackathon evaluation, with Friendbot available for one-click Testnet wallet funding.
- Public catalog browsing and marketplace discovery intentionally require no login; only publishing, purchasing, dashboard management, and review link management require a Stellar wallet (external or one-click Testnet wallet), and offline WAV verification and client review viewing require zero accounts or wallets.
- Local DSP BPM and musical key detection provide informed starting estimates that musicians can review and adjust prior to signing, ensuring high accuracy on real-world loops and one-shots.
- Existing production PostgreSQL tables and R2 objects remain untouched under additive schema rules.
