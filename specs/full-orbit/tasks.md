# Tasks — StemProof for Full Orbit

**Input** — [Specification](spec.md) · [Plan](plan.md) · [Connected contracts](contracts/connected.md) · [Quickstart](quickstart.md) · [Original checklist](../verify-music-licenses/tasks.md)

**Scope** — 96 tasks on `main` for the December 2026 testnet submission. IDs are local to this file. Paths start at the repository root and include planned files. Keep existing behavior that passes the stated checks. An open verification task does not imply the feature is missing.

**Execution** — Read the constitution and AGENTS.md. Use PowerShell and Impeccable for UI work. Write failure and success tests before behavior changes. Mark a task complete only with its check or artifact. Keep blocked work unchecked and record the dependency, owner and remaining risk in `docs/acceptance/full-orbit-baseline.md`. Continue independent work. Never invent successful transactions, provider runs or trials. No commit, spending, outbound invitations, deployment or publication without applicable permission.

**Format** — [P] means eligible for parallel work within the indicated batch. [USn] maps to a user story. For each phase capture the change, judging benefit, risk and reproducible evidence. Rebuild and repeat affected checks after fixes.

## Coverage and scheduling

| Original prompt | Scope | Tasks | Gate |
|---|---|---|---|
| 0 | Audit and common prerequisites | T001–T010 | Baseline |
| 6 | US1 judge experience and offline evidence | T011–T018 | FR-01 |
| 1 | US2 managed and independent teams | T019–T028 | FR-02, FR-03 |
| 2 | US3 phone signing and wallet | T029–T039 | FR-04, FR-05 |
| 3 | US4 connected approvals | T040–T053 | FR-06, FR-07 |
| 4 | US5 settlement | T054–T063 | FR-08 |
| 5 | US6 delivery and editing | T064–T073 | FR-09 |
| 7 | US7 usability and trials | T074–T081 | FR-10 |
| 8–9 | Deployment, judge instructions, validation and submission | T082–T096 | FR-11 and all journeys |

## Phase 1 — Setup and baseline

**Purpose** — Establish a dated baseline and list external dependencies. Preserve the existing working tree on main.

- [X] T001 [P] Inventory the current main revision and uncommitted changes. Map each FR to existing behavior, missing tests, new work and evidence. Distinguish historical purchases from new development. — `docs/acceptance/full-orbit-baseline.md`
- [X] T002 [P] Inventory OIDC, PostgreSQL, object storage, SMTP, authority custody, wallet, collector and archive prerequisites. Name missing approvals, owners, disabled states and independent work for each. — `docs/operations/full-orbit-dependencies.md`
- [X] T003 [P] Prepare neutral equivalent campaign tasks for three producers or editors, two offline reviewers, two machines and two players. Alternate order and obtain permission before recruiting. — `docs/research/trial-plan.md`
- [X] T004 Run the quickstart baseline against a clean build. Record versions, fixture provenance, failing suites, performance and unavailable checks before changing behavior. — `docs/acceptance/full-orbit-baseline.md`

**Checkpoint** — Baseline and trial design recorded.

## Phase 2 — Foundational contracts and test boundaries

**Purpose** — Fix the trust, service and test boundaries before implementation. Treat offline replay as a separate release capability.

- [X] T005 [P] Pin the account-free entry point, standalone launch without requests to the network and honest missing-service states. Keep real fixture paths in scripts/example-files.json. — `tests/e2e/full-orbit-offline.spec.ts`
- [X] T006 [P] Specify authority custody, independent root distribution, dated epoch and revocation policy, key separation, metadata exposure and fallback boundaries. Document rejected shortcuts. — `docs/operations/full-orbit-trust.md`
- [X] T007 [P] Build isolated producer, musician, reviewer, editor and client browser contexts using real artifacts. Separate offline runs from opt-in connected runs and keep credentials out of traces. — `tests/e2e/full-orbit-profiles.ts`
- [X] T008 Pin versioned request and response fields, error states, scope checks, revision conflicts, retention and idempotency per operation. Check compatibility against the four v1 contracts. — `specs/full-orbit/contracts/connected.md`
- [X] T009 Validate connected prerequisites and testnet identity at startup. Disable unavailable capabilities explicitly in apps/studio/src/HostEntry.tsx while retaining local and standalone entry points. — `apps/workspace-service/src/config.ts`
- [X] T010 Exercise absent configuration, cross-origin denial, schema upgrades and restart with disposable PostgreSQL. Prove disabling collaboration leaves the receipt service and offline replay operational. — `apps/workspace-service/test.ps1`

**Checkpoint** — Shared contracts and isolated harness ready.

## Phase 3 — User Story 1 — Judge the offline proof (P1) · MVP

**Goal** — A judge can try the identical recordings without an account, inspect genuine Stellar evidence and leave with a reproducible demonstration.

**Independent test** — On a clean machine run the documented demo, then disconnect. A and B have identical audio and valid settlements. Changing the independent brief reverses only the matching edition. Export the matching PDF and reject altered or unsupported evidence.

- [X] T011 [P] [US1] Extend the example regression to compare decoded samples, reverse the matching campaign, download both correct reports and enter a clean personal review without inherited trust. — `tests/e2e/self-service.spec.ts`
- [X] T012 [P] [US1] Check ordinary WAV, stripped copy with and without backup, one-sample mutation, wrong campaign, invalid grant, replaced receipt and absent policy. Assert specific recovery and no false pass. — `tests/e2e/verifier-errors.spec.ts`
- [X] T013 [US1] Revalidate cleared A/B testnet purchases, grants, 15-second PCM equality, distinct scopes, recut and backup against docs/release/transactions.md. Record network, contract, hashes, ledgers, fees and controlled participants. — `fixtures/index.json`
- [X] T014 [US1] Expose only cleared demonstration materials through scripts/preview.mjs and scripts/build.ps1. Package the standalone verifier, paired proofs, independent briefs, sample-only review materials and reproducible checksums. — `scripts/example-files.json`
- [X] T015 [US1] Verify and repair the real listen, compare, change brief and inspect payment journey. Keep the matching report primary in apps/verifier/src/ReportActions.tsx and identify historical testnet data. — `apps/verifier/src/Listening.tsx`
- [X] T016 [US1] Give each failure a distinct explanation and action. Keep raw diagnostics expandable, preserve separate settlement and campaign results and explain limits on legal conclusions. — `apps/verifier/src/Findings.tsx`
- [X] T017 [US1] Provide a single resource list with working downloads, offline directions and test-only provenance. Ensure apps/verifier/src/App.tsx exposes it without login or hosted services. — `apps/studio/src/demo/Fixtures.ts`
- [ ] T018 [US1] Run pnpm demo -Check -Port 5307 and pnpm demo. Authenticate the kit independently, disconnect a second device and reproduce both verdicts, exported reports and a negative control within the first 48 hours. — `docs/acceptance/full-orbit-offline.md`

**Checkpoint** — SC-01 and the offline MVP demonstrated.

## Phase 4 — User Story 2 — Start a managed team (P1)

**Goal** — A producer can start with authenticated testnet configuration and enroll collaborators without collecting technical files. Reviewers retain the independent path.

**Independent test** — Create a standard project without manual trust input. Verify a genuine binding independently. Substitute a wrong payout or expired deployment and observe a blocked enrollment. Reopen a historical project with its dated policy.

- [X] T019 [P] [US2] Reject replayed challenges, mismatched network, wrong payout, expired identity, unauthorized issuer, self-approved bindings and conflicting enrollments. — `apps/workspace-service/test/enrollment.test.ts`
- [X] T020 [P] [US2] Exercise automatic setup, offline custom policy import, rotation, a forged or unavailable package and historical recheck. Require Unknown or blocked setup for insufficient evidence. — `tests/e2e/full-orbit-trust.spec.ts`
- [X] T021 [US2] Add additive migrations for expiring challenges, separately proven bindings, versioned policies, issuer references, revocations and audit events. Retain historical revisions and test rollback. — `apps/workspace-service/src/schema.sql`
- [X] T022 [US2] Verify separate domain-bound proofs for authenticated subject, signing key and payout account. Consume each challenge once. Require fresh proof for replacements and route disputes to independent review. — `apps/workspace-service/src/enrollment.ts`
- [X] T023 [US2] Generate canonical dated testnet packages from approved deployment and validated bindings. Sign through a protected authority distinct from participants. Refuse unknown epochs and missing authority access. — `apps/workspace-service/src/trust.ts`
- [X] T024 [US2] Authorize scoped enrollment, renewal, revocation and historical package retrieval. Record provenance, redact evidence and deny cross-workspace access. — `apps/workspace-service/src/service.ts`
- [X] T025 [US2] Authenticate package bytes, issuer, network, version, validity and revocation using independently provisioned roots before passing v1 inputs to packages/ui/src/reviewKit.ts. Reject trust derived solely from a WAV or producer. — `packages/ui/src/managedTrust.ts`
- [X] T026 [US2] Default eligible connected projects to managed setup. Show pending, confirmed and review-required states. Keep apps/studio/src/trust/Reviewer.tsx available for independent setup without silent mode switching. — `apps/studio/src/trust/TrustSetup.tsx`
- [X] T027 [US2] Retrieve matching authenticated inputs for connected review. Export an offline package with issuer, as-of date and freshness limits. Preserve manual review and expose trust provenance. — `apps/verifier/src/TrustInputs.tsx`
- [X] T028 [US2] Prove setup with no manual files and repeat historical review without network. Record independent authority checks, replacement and revocation outcomes, outage behavior and any unavailable integrations. — `docs/acceptance/full-orbit-trust.md`

**Checkpoint** — Managed and independent provenance distinguishable.

## Phase 5 — User Story 3 — Join and sign on a phone (P1)

**Goal** — An invited musician can authenticate, confirm an original recording, set up signing and a test wallet, and explicitly approve the reviewed terms.

**Independent test** — At 375px use a real invitation or a portable request. Reject a wrong WAV, key and wallet. Sign a quote and then a distinct final offer. Verify both signatures and check a replacement credential cannot sign as the old key.

- [X] T029 [P] [US3] Test a first-time phone user, existing user, lost device, mismatched source, wrong signing account, wrong network, declined wallet prompt and separate quote and final approval. — `tests/e2e/full-orbit-musician.spec.ts`
- [X] T030 [P] [US3] Prove backwards-compatible unlock, invalid recovery rejection, fresh authorization per signature, immutable reviewed bytes and historical verification after replacement. — `apps/studio/src/keys/keyfile.test.ts`
- [X] T031 [US3] Extend verified email OIDC sign-in with safe invitation return, expiry, logout, session renewal and recovery. Test that a restored session alone cannot sign or decrypt prior transfers. — `apps/workspace-service/src/auth.ts`
- [X] T032 [US3] Persist minimal professional profile and setup status with multiple project memberships. Apply server-side role checks in apps/workspace-service/src/service.ts and isolate browser data across account changes. — `apps/workspace-service/src/schema.sql`
- [X] T033 [US3] Evaluate supported passkey-assisted protection against Ed25519 compatibility, device loss and offline needs. Record the chosen protections, device matrix and encrypted-file fallback before implementing. — `docs/operations/signing.md`
- [X] T034 [US3] Implement the supported protected local key lifecycle with explicit unlock, lock and replacement. Keep encrypted export and import via apps/studio/src/keys/keyfile.ts. Never substitute login for consent. — `apps/studio/src/keys/session.ts`
- [X] T035 [US3] Guide first use, backup, recovery, revocation and re-enrollment. Show only public details for sharing and clearly identify which older assets need their previous key. — `apps/studio/src/keys/KeyManager.tsx`
- [X] T036 [US3] Connect a supported testnet wallet, confirm ownership through enrollment, show network and funding state, and offer dedicated test account guidance, reconnect and recovery. Explain that test XLM has no cash value. — `apps/studio/src/offers/Setup.tsx`
- [X] T037 [US3] Guide listening and independent source confirmation, price, payout, deadline, permissions, restrictions and agreement review. Preserve alias warnings, wrong-file blocking and the locked-arrangement recovery path. — `apps/studio/src/offers/MusicianReview.tsx`
- [X] T038 [US3] Bind the displayed recording, client, scope, price, destination and revision to the exact quote or final offer bytes. Require separate explicit approval and reject intervening edits or wrong keys. — `apps/studio/src/offers/sign.ts`
- [X] T039 [US3] Unify invited and returning flows with mobile progress and next steps. Demonstrate enrollment through a portable request before connected inbox integration. Verify both signatures in tests/e2e/people.spec.ts. — `apps/studio/src/Contributor.tsx`

**Checkpoint** — One signer completed both ceremonies in a 375 px Chromium viewport. See the [Phase 5 rehearsal and external checks](../../docs/acceptance/full-orbit-musician.md).

## Phase 6 — User Story 4 — Collect approvals across devices (P1)

**Goal** — A producer can move a local draft into a private workspace, exchange quotes and obtain three approvals without relaying files manually.

**Independent test** — Use isolated producer and musician sessions. Reopen on a second device, negotiate a revision, reject a stale response and receive three current consents. A revoked guest cannot fetch the recording. Repeat one portable exchange offline.

- [X] T040 [P] [US4] Cover tenant isolation, expired, revoked, forwarded and reused invitations, unauthorized object access, duplicate retries, stale parents and account changes. — `apps/workspace-service/test/collaboration.test.ts`
- [X] T041 [P] [US4] Exercise distinct browser sessions from invitation through revised quotes and three consents. Interrupt sync, reopen on a new device and assert the connected path needs no manual JSON. — `tests/live/connected.spec.ts`
- [X] T042 [US4] Persist encrypted project revisions, participant scopes, invitation purpose and status, object references, inbox events and idempotent notification jobs. Index by tenant and project. — `apps/workspace-service/src/schema.sql`
- [X] T043 [US4] Implement scoped snapshot and revision operations, expected-version conflicts, resumable object references and deduplicated events. Never overwrite a divergent edit or accept an unvalidated response as consent. — `apps/workspace-service/src/projects.ts`
- [X] T044 [US4] Expose project, transfer and inbox operations with per-request recipient checks. Bind expiring invitation redemption to verified identity, role, part and project. Support decline, cancellation and resend invalidation. — `apps/workspace-service/src/service.ts`
- [X] T045 [US4] Use the configured SMTP transport with durable retries, expiry and duplicate suppression. Keep secrets out of logs and expose an honest unsent state when delivery is unavailable. — `apps/workspace-service/src/notifications.ts`
- [X] T046 [US4] Use apps/studio/src/sealed.ts for consent-based migration and authenticated encrypted transfers of arrangements, sources, briefs, terms, responses and delivery metadata. Support retry, digest validation and key recovery. — `apps/studio/src/Sharing.tsx`
- [X] T047 [US4] Implement connected autosave, version-aware resume and explicit conflict resolution. Preserve untouched local originals and prevent another account inheriting an open draft. — `apps/studio/src/orders/draft.ts`
- [X] T048 [US4] Integrate role-specific links and email, setup progress, cancellation and resend. Keep local menu directions, named versus open roster choice and re-confirmation on any assignment change. — `apps/studio/src/orders/People.tsx`
- [X] T049 [US4] Share a separately approved client brief with the producer. Reconcile campaign, recipient and dates in apps/studio/src/orders/BriefComparison.tsx before requests and retain the original on discard. — `apps/verifier/src/BriefBuilder.tsx`
- [X] T050 [US4] Add scoped unread items, filters, deadlines, automatic updates and direct actions for requests, revised offers, declines, approvals, payments and deliveries. Wire navigation in packages/ui/src/AppShell.tsx. — `apps/studio/src/Inbox.tsx`
- [X] T051 [US4] Route validated encrypted requests and replies through the connected inbox. Recheck assigned key, payout, recording, terms and revision on import. Invalidate affected approvals on revisions and reject expired replies. — `apps/studio/src/offers/ConsentBoard.tsx`
- [X] T052 [US4] Open the scoped inbox item, distinguish streamed preview from independently matched original, submit signed responses and display receipt or retry. Retain manual export and import offline. — `apps/studio/src/Contributor.tsx`
- [X] T053 [US4] Run approved isolated service and browser trials with real OIDC, storage and mail where configured. Record cross-device resume, revocation, revision, three approvals and an offline exchange separately. — `docs/acceptance/full-orbit-connected.md`

**Checkpoint** — SC-02 passed in isolated Chromium profiles on one host. See the [Phase 6 rehearsal and provider limits](../../docs/acceptance/full-orbit-connected.md).

## Phase 7 — User Story 5 — Settle and explain three payments (P1)

**Goal** — A producer sees the exact XLM obligation before authorizing a single checkout. Musicians and judges can distinguish submission, settlement and verified evidence.

**Independent test** — Replay a genuine receipt offline, reject a different order and prove rollback in the contract suite. In an approved fresh pilot interrupt confirmation, recover once and reconcile each balance and fee without resending.

- [X] T054 [P] [US5] Cover simultaneous tabs, duplicate clicks, rejection, interrupted submission, unknown status, stale receipts and restart. Assert zero automatic resubmissions after an uncertain result. — `apps/studio/src/orders/journal.test.ts`
- [X] T055 [P] [US5] Replay real transfers and collector restart. Reject wrong contract, ledger, asset, payer, amount, destination, order or policy. Check pending and unavailable states never appear settled. — `tests/e2e/receipt-service.spec.ts`
- [X] T056 [US5] Display campaign, signed terms, three recipients and payouts, XLM subtotal, network fee, final total, balance, network and explicit wallet approval. Block invalid or changed obligations. — `apps/studio/src/orders/CheckoutReview.tsx`
- [X] T057 [US5] Audit the final preflight and durable order lock before submission. Bind the selected wallet and deployment, reject replay and preserve the journal before handoff. — `apps/studio/src/orders/submit.ts`
- [X] T058 [US5] Reconcile on restart or interruption against the original order, transaction and settlement marker. Permit retry only after a conclusive safe result. Keep imported journals non-broadcasting. — `apps/studio/src/orders/reconcile.ts`
- [X] T059 [US5] Verify durable collection across archive delay, backoff, interrupted writes and restart. Correct gaps in apps/studio/src/receipts/verify.ts before exposing authenticated settlement. — `apps/receipt-service/src/worker.ts`
- [X] T060 [US5] Deliver scoped payment progress to each contributor. Show expected amount, destination, order and evidence, distinguishing submitted, confirmed, verified, failed and unresolved. — `apps/studio/src/orders/PaymentStatus.tsx`
- [X] T061 [US5] Show expandable genuine network, contract, ledger, timestamp, transaction hash, three transfers and network-correct explorer links. Preserve local inspection when offline and label historical data. — `apps/verifier/src/Payments.tsx`
- [X] T062 [US5] Run the atomic rollback, invalid third payout and eligible fresh-account tests against contracts/checkout. Match Rust, browser and CLI replay. Record balance deltas separately from fees. — `docs/acceptance/us2.md`
- [X] T063 [US5] Prepare fresh role bindings and approvals in apps/studio/src/demo/LiveOrder.tsx. Only with authorization run pnpm test:testnet, interrupt after submission, reconcile, verify all payouts and archive timing. Record a blocked pilot if prerequisites are missing. — `docs/acceptance/live-pilot.md`

**Checkpoint** — [Historical replay and rollback](../../docs/acceptance/us2.md#full-orbit-phase-7-replay-on-14-december-2026) passed. SC-03 passed in the [authorized controlled testnet pilot](../../docs/acceptance/live-pilot.md) on 15 December 2026.

## Phase 8 — User Story 6 — Deliver the right licensed mix (P1)

**Goal** — A client can approve an independent brief, open a protected delivery, understand restrictions, download permitted files and request changes. An editor can make a permitted cut.

**Independent test** — In a separate client profile switch briefs, verify a permitted download offline, request a change and revoke hosted access. Reject a source-restricted export and a prohibited recut. Reverify an authorized six-second edition.

- [X] T064 [P] [US6] Test permission-aware artifacts, isolated-source leakage through backups, wrong campaign, replaced files, missing evidence and unauthorized recuts. Assert original approval and settlement scope. — `tests/e2e/delivery.spec.ts`
- [X] T065 [P] [US6] Reject unrelated clients, expired links, revoked sessions, stale editions and requests for restricted objects. Test concurrent revocation and access-log minimization. — `apps/workspace-service/test/deliveries.test.ts`
- [X] T066 [US6] Add scoped delivery grants, edition and artifact references, expiry, revocation, access events and revision requests without raw agreements or credentials. — `apps/workspace-service/src/schema.sql`
- [X] T067 [US6] Implement authenticated client grants, expiry, revocation, permitted encrypted object retrieval and revision feedback. Register routes in apps/workspace-service/src/service.ts and enforce access on every retrieval. — `apps/workspace-service/src/deliveries.ts`
- [X] T068 [US6] Audit both delivery and backup contents against each permission. Refuse unauthorized isolated recordings, report text and embedded sources before upload, including restricted private masters. — `apps/studio/src/export/eligibility.ts`
- [X] T069 [US6] Preview the actual package, confirm intended recipient and expiry, create and share a scoped delivery, inspect history, revoke and explain the limits of revoking downloads. — `apps/studio/src/export/DeliveryPanel.tsx`
- [X] T070 [US6] Open a focused client view through apps/verifier/src/App.tsx. Include producer, client, project, waveform, duration, dates, permissions, restrictions, approvals, integrity and separate payment findings using the real verifier. — `apps/verifier/src/Delivery.tsx`
- [X] T071 [US6] Offer only allowed WAVs, redacted or private reports as permitted, authenticated offline materials and revision requests. Recheck the independent brief, clear stale results and distinguish missing evidence from conflict. — `apps/verifier/src/ReportActions.tsx`
- [X] T072 [US6] Route approved changes through the authorized editor. Keep original references, block denied edits, sign the new edition and re-request approval when outside the original scope. — `apps/studio/src/recut/RecutPanel.tsx`
- [ ] T073 [US6] Run recipient delivery and revoked-access checks. Reproduce the master and permitted cut on two disconnected machines and in two ordinary players. Record exact outcomes in docs/acceptance/us4.md. — `docs/acceptance/us3.md`

**Checkpoint** — [SC-04 passed locally](../../docs/acceptance/us3.md#full-orbit-phase-8-delivery-on-14-december-2026). [Two disconnected machines](../../docs/acceptance/us4.md#full-orbit-phase-8-reproduction-on-14-december-2026) remain outstanding for T073.

## Phase 9 — User Story 7 — Resume and recover without coaching (P2)

**Goal** — Returning participants see their next action and can recover from interruptions on mobile, keyboard and desktop.

**Independent test** — Reopen an interrupted project, identify the outstanding person, resolve the issue using keyboard alone and complete the task at phone width. Measure independent folder and StemProof reviews with three people.

- [ ] T074 [P] [US7] Cover keyboard order, focus return, error announcements, accessible playback, alternative trim controls, reduced motion and 200% reflow in both themes. — `tests/e2e/accessibility.spec.ts`
- [ ] T075 [P] [US7] Exercise first entry, direct links, returning users, interrupted enrollment and expired sessions. Check task-specific actions and no duplicate tour choices. — `tests/e2e/onboarding.spec.ts`
- [ ] T076 [US7] Prioritize current work, pending requests, deadlines, payment updates and recent deliveries. Derive the waiting person and next action from persisted state in apps/studio/src/Progress.tsx. — `apps/studio/src/Room.tsx`
- [ ] T077 [US7] Verify filters, resume, recovery and safe duplication across local and hosted projects. Never carry signatures, authorization or order identity into a new project. — `apps/studio/src/Library.tsx`
- [ ] T078 [US7] Apply Impeccable and the existing design system to task guidance, saving, empty, loading, conflict and recovery states. Keep material risks visible and technical data expandable. — `packages/ui/src/Journey.tsx`
- [ ] T079 [US7] Inspect real Studio and verifier screens at 320, 375, 390, 768, 1024, 1440 and 1920px. Fix clipping, touch targets, contrast, scroll and dialog layout in apps/verifier/src/style.css and shared styles. — `apps/studio/src/room.css`
- [ ] T080 [US7] With permission run three independent paired folder and app trials on the frozen candidate. Report sample size, task order, errors, incomplete runs, medians, percentage change, unaided choices and willingness against SC-05. — `docs/research/results.md`
- [ ] T081 [US7] Triage observed friction, add failing regressions to tests/e2e/people.spec.ts and fix affected paths. Keep original observations and retests distinct and repeat affected release checks. — `docs/acceptance/usability.md`

**Checkpoint** — SC-05 outcomes measured, including any shortfall.

## Phase 10 — Polish, release and submission

**Purpose** — Make each claim reproducible. Start independent documentation early, then validate the frozen candidate.

- [ ] T082 [P] Document testnet hosting, OIDC callbacks, SMTP, encrypted object storage, database upgrades, collector persistence, authority provisioning, health, rollback, retention and secret-free failure diagnostics. — `docs/operations/deployment.md`
- [ ] T083 [P] Write a two-to-three-minute script and shot list with a timed 90-second core. Show identical audio, approvals, settlement, export, visible disconnect, reversed campaign and public Stellar proof. — `docs/demo/rehearsal.md`
- [ ] T084 [P] Map the four judging categories to concrete checks and limitations. Document the existing baseline and actual competition work, tradeoffs and judge reproduction steps without claiming an unmeasured score. — `docs/release/criteria.md`
- [ ] T085 Apply least-privilege deployed asset, WASM, worker, wallet and service policies. Verify headers reach the built site and standalone HTML remains disconnected. Check scripts/build.ps1 artifacts. — `apps/studio/public/_headers`
- [ ] T086 Verify a clean one-command launch after prerequisites. Separate quick demo, full build, contract development, connected operation and opt-in testnet paths. Fix missing downloads or broken startup. — `scripts/demo.ps1`
- [ ] T087 Write How to run with the tested command, environment names, product audience, limitations, actual network references, explorer links, evidence walkthrough, offline instructions, license and only verified deployment URLs. — `README.md`
- [ ] T088 Diagram participants, encryption, authorization, Stellar checkout, proof collection, authenticated trust, offline boundaries and revocation. Link the diagrams and extension points from README.md. — `docs/operations/full-orbit-architecture.md`
- [ ] T089 Prepare a testnet-only release configuration. With explicit approval deploy to isolated HTTPS staging, check real provider integrations, wallet, service restart, downloaded kit and rollback. Record unavailable dependencies independently. — `docs/acceptance/staging.md`
- [ ] T090 Follow the rehearsal guide across isolated producer, musician, client, editor and judge sessions. Use the approved T063 pilot evidence, then export, disconnect and verify. Record artifact references or specific blockers. — `docs/acceptance/full-orbit-journeys.md`
- [ ] T091 Rehearse wrong identity, evidence and scope, interrupted upload, revocation, expired offers, session loss, duplicate payment, missing receipt and legacy compatibility across CLI, browser and services. Fix regressions and rerun. — `docs/acceptance/adversarial.md`
- [ ] T092 Freeze inputs and run clean setup, repository formatting and lint checks where configured, types, Rust, contracts, signing, services, integration, replay, browser, offline, accessibility, benchmarks and pnpm release. Record each command, outcome and skips. — `docs/acceptance/clean-build.md`
- [ ] T093 Verify every advertised contract, network, reference and actual fee against the frozen artifacts. Keep the budget decision in docs/release/budget.md explicitly testnet-only. Refresh all downstream evidence if a fixture changes. — `docs/release/transactions.md`
- [ ] T094 Rehearse the clean build on intended devices. For authorized capture, inspect captions, legibility, sound, durations, private-data exposure and claims. Record a checksum or disclose that optional video was omitted. — `docs/demo/video.md`
- [ ] T095 Reconcile FR-01 through FR-11 and SC-01 through SC-06 against actual results. Review licenses, attribution, secrets, constitution, frozen revision and checksums. Separate replay, staging, live and publication readiness. — `docs/release/checklist.md`
- [ ] T096 Check current official rules, exact cutoff and timezone. Prepare public source, README, artifacts, testnet references and optional video. Only with explicit approval publish, check public links from a clean session and submit. Record confirmation or leave pending. — `docs/release/submission.md`

**Checkpoint** — SC-06 assessed against the exact candidate.

## Dependencies and parallel execution

Setup → foundation → account-free MVP. Keep that proof runnable throughout. After foundation, start independent story tests and contracts. US2 supplies enrollment for US3. US3 and US2 feed US4. US4 provides current consent to US5. US5 provides settlement to US6. US7 spans all screens and finishes after US6. Freeze only after the affected checks pass or an unavailable capability has been explicitly excluded from claims.

| Story | Independent batch | Integration prerequisite |
|---|---|---|
| US1 | T011 and T012 | Attributable purchases before packaging |
| US2 | T019 and T020 | T008 and independently provisioned authority before managed success |
| US3 | T029 and T030 | T022 for ownership proof, T034 for key protection |
| US4 | T040 and T041 | US2 and US3 for live exchanges |
| US5 | T054 and T055 | Use historical replay first, US4 and authorization for the fresh pilot |
| US6 | T064 and T065 | Use historical masters first, US5 for a new delivery |
| US7 | T074 and T075 | T003 and stable full journeys before measured trials |

T001–T003 can start together. T005–T007 follow setup. T082–T084 can start once the baseline is known. Serialize shared schema, router and app shell edits. If T063 lacks an environment, prepare T089 first, then run the approved pilot once and reference it from T090. Do not repeat a purchase merely for documentation. T095 and T096 are final gates.

## Implementation strategy

1. Protect the no-account proof first. Run US1 in the first 48 hours and repeat on the final build. If independent settlement or audio reproduction fails, resolve it before expanding scope.
2. Deliver the connected journey incrementally. Use existing OIDC, PostgreSQL, encrypted transfers, receipt service and v1 formats. Keep external failures isolated from offline functionality.
3. Apply the [December schedule](plan.md). Stop expanding scope by December 26. Reserve December 27–28 for fixes, verification and submission preparation. Keep December 29 as contingency.
4. Preserve the previous checklist. Its remaining IDs map to follow-up work below. Check the original acceptance evidence before changing any historical status.

| Original open IDs | Full Orbit follow-up |
|---|---|
| T006 | T003, T080 |
| T273, T277, T279, T280 | T063, T085, T089–T090 |
| T281, T284, T285, T286 | T013–T014, T018, T092–T093. Mainnet estimates remain conditional and out of scope. |
| T290–T292 | T080–T081 |
| T293–T294 | T083, T094 |
| T296, T298–T300 | T087–T088, T095–T096 |
