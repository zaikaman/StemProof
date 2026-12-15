---
description: "Implementation and release tasks for StemProof music licensing and offline verification"
---

# Tasks: StemProof music licensing and offline verification

**Working branch** `main` only · **Scope** 300 tasks across seven phases · **First decision** T072 at build hour 48

Follow the [specification](spec.md), [implementation plan](plan.md), [data model](data-model.md), [research](research.md) and [quickstart](quickstart.md). The four v1 contracts define [consent and checkout](contracts/checkout.md), [settlement](contracts/receipts.md), [audio and packaging](contracts/media.md) and [independent review](contracts/review.md).

**Finish line.** A studio can create a new project with its own recordings, collect three real signatures, settle one payment, recover from an interruption and deliver files to the right person. A client on a disconnected computer can check a genuine purchase against their own brief, export evidence, reject tampering and make an authorized recut. The public demo must use those same paths.

| Phase | Tasks | Count | Evidence required to leave the phase |
|---|---|---:|---|
| 1 · Setup | T001–T015 | 15 | Reproducible workspace and test runners |
| 2 · Foundation | T016–T072 | 57 | Real testnet checkout and disconnected negative controls |
| 3 · US1, P1 | T073–T117 | 45 | Cold offline review, comparison, original agreements and PDF |
| 4 · US2, P1 | T118–T193 | 76 | Contributor approval, atomic payment, restart and proof recovery |
| 5 · US3, P1 | T194–T232 | 39 | Playable private WAV, matching backup, permitted clean copy |
| 6 · US4, P2 | T233–T249 | 17 | Independently verifiable six-second recut |
| 7 · Release | T250–T300 | 51 | Adversarial results, reproducible deployment, reviewer trials and submission record |

## Working rules

- Use PowerShell and project-root-relative paths. Follow the [constitution](../../.specify/memory/constitution.md). Preserve the existing work on `main`. Do not create or switch branches.
- Each box names its primary file. Include required imports, exports, module registration, routes, dependency lock updates and test wiring in the same change. A detached component, stub, mock success or skipped assertion cannot close a product task.
- Work in numeric order. A consecutive run of `[P]` tasks can proceed together once the previous group is complete. They own different files. Join the group before touching shared wiring. Test authors can prepare expectations before the implementation or fixture exists. Register test modules and run the combined assertions at the join point.
- Start each behavior with a failing test for the intended reason. Then make it pass, exercise boundary cases and rerun the affected suite. For existing behavior, establish a passing baseline and demonstrate that the relevant mutation fails. For documentation alone, check instructions, links and sample paths.
- Mark a box complete only after checking its result. Record commands, revision, expected versus observed results and unresolved limitations in the named evidence file or `docs/build/log.md`. Keep private material out of test evidence. Leave blocked checks open.
- Use the [test boundaries](plan.md#test-boundaries) throughout. Run local signing tests with ephemeral keys and a separate immutable public replay suite. Real fresh signing and successful new purchase-to-recut acceptance belong only to the operator-run testnet path. Never assert a paid result from simulated transport. Never sign, broadcast, spend, contact participants, deploy to external accounts or publish without the relevant authorization. A status retry may fetch evidence only.
- Days and hours are targets for one developer. The checkboxes break work into verifiable steps. Count build hours from the start recorded in T002. If the 48-hour gate fails, use the [stop decision](plan.md#delivery-sequence) before any UI expansion. Never downgrade a settlement check to make a demo pass.

## Phase 1: Setup (shared infrastructure)

Prepare the smallest workspace that can compile the proof path first. Use the exact dependency candidates and compatibility checks in the plan.

### Workspace and tools

- [X] T001 Confirm the working branch is main, read the managed plan reference and preserve local edits. Resolve the feature using the PowerShell prerequisite check and stop if it selects another feature. — `AGENTS.md`
- [X] T002 Record the build start in UTC, the hour-8, 24, 36 and 48 deadlines and the machine used. Separate pre-build planning time from implementation evidence. — `docs/build/log.md`
- [X] T003 [P] Preserve the existing Spec Kit rules. Exclude dependency caches, build outputs, local wallets, key files, recovery exports, service volumes, live RPC dumps and environment files while allowing curated fixtures. — `.gitignore`
- [X] T004 [P] Pin Rust 1.93.0 with rustfmt, clippy, wasm32v1-none and wasm32-unknown-unknown. Confirm the native Windows x64 linker works with a minimal build. — `rust-toolchain.toml`
- [X] T005 [P] Include apps/* and packages/* and pin Node 24 and pnpm 10.22.0 in `package.json`. Set strict engine checks and make runtime and dev scripts explicit. — `pnpm-workspace.yaml`
- [ ] T006 [P] Prepare a neutral task script for three producers or editors, two offline reviewers, two independent machines and two audio players. Reserve trial slots through authorized channels and avoid showing the answer key. Plan the first disconnected check for hour 48. Obtain permission before recruiting or contacting anyone. — `docs/research/trial-plan.md`
- [X] T007 [P] Detect CLI, compiler, targets, Node, pnpm, Go and wasm-bindgen versions with actionable errors. Flag the observed Stellar CLI 25.1.0 and require 30.0.1 for deployment. — `scripts/check-tools.ps1`
- [X] T008 Install or select the reviewed CLI, wasm-bindgen CLI 0.2.130 and pinned exnode outside the source tree. Run the tool check. Record versions, artifact origins and verified checksums. — `docs/build/toolchain.md`
- [X] T009 Register contracts/checkout and the audio, package, verification, wasm and cli crates with minimal compilable manifests and library or binary entry points. Isolate Soroban features from browser dependencies. — `Cargo.toml`
- [X] T010 [P] Enable strict TypeScript, checked indexed access, consistent module resolution and explicit browser and Node environment types. Keep generated binding paths separate from handwritten source. — `tsconfig.base.json`
- [X] T011 [P] Review both full commit pins from research.md, transitive versions, advisories and redistribution notices. Record any compatibility adjustment with reason, date and rerun requirements. — `docs/build/dependencies.md`
- [X] T012 [P] Reject public-network or ambiguous profiles before any development deployment. Match the RPC network passphrase and protocol with the chosen testnet epoch and fail closed on lookup errors. — `scripts/assert-testnet.ps1`
- [X] T013 Resolve reviewed Rust versions including soroban-sdk 30.0.0, stellar-xdr 30.0.0, Ed25519, SHA-256 and Externalize Core with bundle and config only. Build native and contract targets separately with locked dependencies. — `Cargo.lock`
- [X] T014 Create the workspace package manifests and Vite entry points for studio and verifier, Hono service and UI and Stellar packages. Pin plan candidates and verify a frozen install without dependency overrides hiding incompatibilities. Configure per-app Vite builds, CSS, test aliases and a no-emit typecheck. Check that each app starts with its own empty entry. — `pnpm-lock.yaml`
- [X] T015 Wire the initial deterministic Cargo, Vitest and Playwright runners to the root package. Discover added test files automatically, distinguish missing prerequisites from test failure and prohibit implicit live tests. Set up `vitest.config.ts` and `playwright.config.ts` for temporary isolated profiles, real file URLs and separate service fixtures. Separate deterministic signing and immutable replay tests from the explicit live suite as defined in the plan. Fail if either deterministic suite requests a live key, remote data or a verification bypass. — `scripts/test.ps1`

**Checkpoint.** The guarded testnet configuration, clean workspace, installed tools and locked builds are usable on main. No payment is needed for this checkpoint.

## Phase 2: Foundation (blocking prerequisites)

Prove SC-001 with a real three-recipient purchase. The contract, canonical bytes, audio engine and CLI below serve several stories. Keep fixture tooling separate from user-facing signing and checkout. Use the same production validation code in both paths.

### Hours 0–8 • Trust and the upstream proof

- [X] T016 [P] Import the upstream v2 ledger 65802222 invocation and corresponding independently reviewed validator snapshot. Record original URL, commit, license and SHA-256. Keep it separate from StemProof purchases. — `fixtures/receipts/upstream/README.md`
- [X] T017 [P] Review public and testnet validator memberships, per-organization thresholds, passphrases and reset epochs. Record how the reviewer acquires and authenticates the active policy separately. — `fixtures/trust/profiles.md`
- [X] T018 [P] Prepare three distinct cleared mono PCM16 48 kHz parts and a matching short mix. Record source, permission to redistribute, participant aliases and hashes. Initialize `fixtures/index.json` with stable slot IDs and hashes. Update it as each reviewed artifact is added. Keep unreleased material out of fixture history. Mix original drums, bass and keys for a 15-second ad. Listen to each solo and together, leave headroom, remove clicks and confirm the six-second selection works musically before signing. — `fixtures/audio/README.md`
- [X] T019 [P] Define the expected upstream pass, failure on changed event XDR and incomplete StemProof proof when ledger N transactions are absent. Distinguish an unsupported v1 bundle from a valid v2 bundle. — `crates/verification/tests/upstream.rs`
- [X] T020 Parse bounded v2 input and validator TOML through the pinned Core APIs. Verify the N and N+1 evidence with independent network selection. Return typed certificate and claim data without interpreting a valid header as payment. — `crates/verification/src/certificate.rs`
- [X] T021 Require results, N transactions, successor records and exactly one successful invocation at index zero. Keep missing mandatory evidence distinct from contradictory data and reject unrequested claims. — `crates/verification/src/proof_shape.rs`
- [X] T022 Run the unmodified and altered fixtures. Save commands, measured timings and observed findings. Confirm the source bundle fails the stricter completeness check before proceeding to live checkout. — `docs/build/hour-08.md`

### Hours 8–24 • Shared byte formats and real checkout

- [X] T023 [P] Create independent known-answer vectors for all eight domains (terms, item, quote, order, consent, edition, mono48 and stereo48). Include both initialRecipe encodings, exact preimages, digests, public signatures, non-ASCII text, CRLF and a large u64. Store no private keys. — `fixtures/vectors/signing.json`
- [X] T024 [P] Specify failures for changed fields, wrong slot order, invalid StrKey checksum, decimal padding, duplicate JSON keys, wrong byte lengths, reserved bits and unsupported schema versions. Reject a missing initialRecipe, bad tag, wrong byte count, mismatched fixed recipes and a quote substituted for consent. — `crates/package/tests/canonical.rs`
- [X] T025 [P] Write host tests for a successful call, wrong payer authorization, altered consent, reused order and last-transfer failure. Assert all balances, markers, return bytes and ordered emitted events after each attempt. Register every contract test module from the crate root so Cargo discovers it. In the host failure case confirm that both earlier calls succeeded before the third failed and that all effects rolled back. — `contracts/checkout/src/test.rs`
- [X] T026 [P] Specify input acceptance for little-endian signed mono PCM16 at 48 kHz, one frame through 1,440,000 frames. Reject truncation, wrong rate, extra channels and misaligned bytes. — `crates/audio/tests/pcm.rs`
- [X] T027 Decode lower-case hex, exact G and C address types, nonnegative integer fields and canonical u64 strings with checked arithmetic. Reject unknown fields and duplicate keys before building domain records. — `crates/package/src/scalars.rs`
- [X] T028 Represent a private grant and its public item separately. Validate distinct slots, participants, sources and destinations, exact agreement bytes, permission masks, exclusive expiry and nonempty use periods. Require the conditional initialRecipe field and cross-grant agreement defined in the checkout contract. — `crates/package/src/grant.rs`
- [X] T029 Implement the v1 domain prefix, terminator, typed byte ordering and terms, item, quote, order and consent digests. Cover both initialRecipe branches and the separate quote domain with T023 vectors. Keep private preimages and signatures outside the public order digest. — `crates/package/src/digest.rs`
- [X] T030 Verify 64-byte Ed25519 signatures over the exact slot consent digest. Report the offending slot, reject malformed keys and encodings and invalidate all approvals after any order change. — `crates/package/src/signatures.rs`
- [X] T031 Validate source buffers before interpretation, expose frame counts and compute mono48 and stereo48 digests over frame count and PCM bytes alone. Match the source vectors on an independent runtime. Read and validate canonical mono WAV data for fixture generation, keeping the PCM routines in audio and all container I/O in package. — `crates/audio/src/pcm.rs`
- [X] T032 Implement the specified Item and Marker ABI, persistent key type and stable contract errors. Check generated type encodings against the intended u32 slot and u64 price and deadline fields. — `contracts/checkout/src/types.rs`
- [X] T033 Define the immutable native SAC constructor and settled lookup. Keep the configured C address in instance storage. Ensure the exposed ABI contains no setter, upgrade, deletion, mint or withdrawal method. — `contracts/checkout/src/lib.rs`
- [X] T034 Build order and consent digests in the contract using the host network ID, current contract, configured asset and decoded public payloads. Compare against the native vectors before accepting signatures. — `contracts/checkout/src/hash.rs`
- [X] T035 Require payer authorization over the full call. Enforce three ordered slots, plain G recipients distinct from payer, distinct source digests and musician keys, nonzero amounts, checked totals and ledger time before all deadlines. — `contracts/checkout/src/validate.rs`
- [X] T036 Verify each consent with the host Ed25519 primitive. Exercise invalid signature traps and make sure no marker or transfer survives a failed check. — `contracts/checkout/src/validate.rs`
- [X] T037 Reject an existing persistent payer and order marker. Record the digest and ledger atomically, call the native SAC three times with exact i128 stroops and propagate every failure. — `contracts/checkout/src/settle.rs`
- [X] T038 Expose checkout, emit only the settled event after the three transfers and return the ordered digest. Run host tests including a third-transfer failure after the first two would succeed. — `contracts/checkout/src/lib.rs`
- [X] T039 Build optimized wasm32v1-none using the locked dependency graph. Record WASM hash, inspect the exported ABI and generate TypeScript bindings in `packages/stellar/src/generated/checkout.ts`. Fail if generated contract types disagree with the v1 ABI or public method allowlist. — `scripts/build-contract.ps1`
- [X] T040 Run the testnet guard, derive the network's native SAC, simulate deployment and present cost and constructor fields for explicit approval. Save deployment ID, transaction and code digest with no credentials. — `scripts/deploy-testnet.ps1`
- [X] T041 Independently read back the testnet deployment and constructor transaction. Compare the actual code hash and native SAC with the reviewed build. Refuse to enroll a mismatch. — `fixtures/trust/deployment.json`
- [X] T042 Prepare independent A and B orders at 20,000,000 stroops per slot. Use the same cleared stems and recipient, different order and campaign IDs, three distinct local musician keys and a separate editor. Independently check each role, key and payout before freezing the order. Allow recuts and set initialRecipe to null. Verify preliminary quotes and final signatures in Rust before requesting funds. — `scripts/fixtures/sign-orders.ts`
- [X] T043 Build and simulate one bounded payer-source checkout. Check the complete body and authorization tree before wallet approval. Persist the signed attempt, register its hash with a durable local watcher independent of the submitting process and wait for acknowledgement before a single send. Refuse unresolved retries. Keep this harness outside the production app. — `scripts/fixtures/capture.ts`
- [X] T044 Run purchase A on testnet with one eligible fresh destination. Record signed envelope, result and metadata XDR, ledger, hash and fee. Confirm each balance changes by 2 XLM and identify the live account creation. — `fixtures/receipts/a/capture.json`
- [X] T045 Complete B as a second distinct authorized testnet purchase. Verify identical source hashes, different digests and separate successful transaction references. Preserve sanitized public capture fields only. — `fixtures/receipts/b/capture.json`
- [X] T046 Record two negative results separately. A below-minimum payout must stop during simulation before signing, with no fee. Run T025 directly in the Soroban host and prove execution reached transfer three and rolled back the first two and the marker. Exercise a corrected order with valid consents. Never describe simulation as applied rollback. — `docs/build/hour-24.md`

### Hours 24–36 • Bind payment to consent

- [X] T047 [P] Specify outcomes for A with B's receipt, duplicate claims, missing transactions, changed arguments, wrong policy, tampered return bytes and unauthenticated validator input. — `crates/verification/tests/settlement.rs`
- [X] T048 [P] Construct typed event cases for fake emitters, wrong native string type, missing or extra payments, reordered recipients, scalar amount changes, duplicate checkout events and incorrect order IDs. — `crates/verification/tests/events.rs`
- [X] T049 [P] Collect A and B via the pinned exnode testnet invocation at operation zero with `--txset`. Wait for the successor checkpoint, retain raw bundles with checksums and report progress without resubmitting a transaction. — `scripts/fixtures/collect.ps1`
- [X] T050 [P] Build the dated v1 policy for the two ledgers, independently confirmed signer roles and payouts, immutable checkout and validator file hash. Save reviewed TOML as `fixtures/trust/validators.toml`. — `fixtures/trust/policy.json`
- [X] T051 Validate network, epoch, ledger interval, protocol, checkout, asset and validator snapshot digest before accepting a proof. Reject a mismatch and mark a missing or out-of-coverage policy unknown. — `crates/verification/src/policy.rs`
- [X] T052 Use verified transaction-set inclusion to find exactly one matching transaction. Recompute its network hash and require the supported payer source, one invocation, expected method, arguments, signatures and source authorization tree. — `crates/verification/src/envelope.rs`
- [X] T053 Consume only authenticated contract events. Require three native SAC transfers with the exact symbol, payer, recipient, native string and i128 amount in slot order followed by the pinned checkout's settled event. — `crates/verification/src/transfers.rs`
- [X] T054 Bind return bytes and settled event to the reconstructed ordered digest. Use certified close time for each deadline. Expose ledger, purchase time, transaction hash and matched transfers only after all settlement checks pass. — `crates/verification/src/settlement.rs`
- [X] T055 Provide a native fixture command accepting order, proof and separate policy files. Print a concise transfer-by-transfer audit and stable error codes without embedding the provided trust inputs in the media. Register the proof command in the CLI. Defer fixture rendering and packaging commands to T069 once the required Rust crates are available. — `crates/cli/src/proof.rs`
- [X] T056 Run both positive combinations, crossed receipts, a wrong-network profile and a changed event on a second disconnected machine. Record proof sizes, archive delays, exact failures and machine details. Stop UI work on any false pass. — `docs/build/hour-36.md`

### Hours 36–48 • Portable end-to-end proof

- [X] T057 [P] Specify exact bytes for one-frame impulses, silence, offsets, half-open trims, Q16 rounding of positive and negative ties, cancellation before clipping and positive and negative saturation. — `crates/audio/tests/render.rs`
- [X] T058 [P] Define byte-level golden headers and errors for wrong RIFF size, malformed fmt, duplicate data or stpf chunks, short lengths, oversized fields, invalid odd padding and trailing data. — `crates/package/tests/riff.rs`
- [X] T059 [P] Require both original fixtures to reconstruct identically. Change a single sample and a single campaign ID independently. Expect audio and campaign failures to remain distinguishable from payment failure. — `crates/verification/tests/prototype.rs`
- [X] T060 [P] Author two independent v1 client briefs in this file and `fixtures/briefs/b.json` with distinct IDs, same intended recipient and valid use times. Keep display labels uninformative in blind trials. — `fixtures/briefs/a.json`
- [X] T061 Encode and parse the 57-byte big-endian v1 recipe. Check version, edition kind, three track ranges, checked ends, start positions, mute flags and gains from 0 through 131072. — `crates/audio/src/recipe.rs`
- [X] T062 Sum active samples times Q16 gains in signed i64, round half away from zero once, clamp to i16, duplicate to both channels and interleave little-endian frames. Match every golden sample. — `crates/audio/src/render.rs`
- [X] T063 Decode and emit the v1 manifest with exactly three public items and private terms plus one edition. Enforce valid UTF-8, 128 KiB, maximum nesting 16 and no unknown or repeated fields. — `crates/package/src/manifest.rs`
- [X] T064 Bind the ordered grant digest, original transaction hash, editor public key, recipe bytes and stereo master digest. Verify a signature made outside the verifier and reject any substituted component. Expose exact recipe comparison independently of the editor label. Return the comparison separately from signature validity for T088. — `crates/package/src/edition.rs`
- [X] T065 Read and write STPF version 1 with five little-endian length-prefixed fields. Check the 32 MiB total, 2,880,000-byte per-source cap and 20 MiB proof cap before allocation. Reject leftover bytes. — `crates/package/src/evidence.rs`
- [X] T066 Write standard 16-byte PCM fmt and data followed by optional stpf. Check 40 MiB maximum, 64 chunks, file length, rate, alignment, odd padding and checked offsets. Skip only well-formed unrelated chunks. — `crates/package/src/riff.rs`
- [X] T067 Hash each supplied source, render the signed recipe and compare delivered PCM frame by frame and channel by channel. Report the first differing frame and preserve settlement evidence on an audio failure. — `crates/verification/src/reproduce.rs`
- [X] T068 Compare every committed private preimage with its grant, then compare signed campaign and recipient IDs with the independent brief. Keep an absent expected project undetermined. — `crates/verification/src/campaign.rs`
- [X] T069 Add the fixture rendering and packaging commands to `crates/cli/src/fixtures.rs`. Use that tooling and the authorized local editor key to create `fixtures/masters/a.wav` and `fixtures/masters/b.wav` from the same 15-second recipe. Check identical PCM and distinct valid purchase and edition digests. Use only grants that explicitly allow demonstration handoff, publication, trimming and recut. — `scripts/fixtures/package.ts`
- [X] T070 Create deterministic copies with exactly one LSB changed in a nonsaturated sample and one exchanged receipt. Record original and result hashes, byte offsets and affected check in `fixtures/tampered/index.json`. — `scripts/fixtures/mutate.ts`
- [X] T071 Expose a minimal native verify path for WAV, brief, policy and validator files. Wire independent audio, consent, campaign and settlement results for the disconnected test. Withhold any unsupported check. Include the independent trust roster and editor permission checks needed for the fixture gate. — `crates/cli/src/main.rs`
- [X] T072 Cold-open both WAVs in two ordinary players across the two computers. Have a reviewer use the native verifier on the disconnected second computer. Match three payments, reject the borrowed receipt and one-sample change, then switch briefs. Record timestamps, outputs and the go or stop decision. — `docs/build/hour-48.md`

**Checkpoint.** T072 is mandatory. Continue only with a recorded successful real checkout, a different valid receipt rejected for the wrong order and a detected one-sample change on a disconnected machine. Preserve any timing miss in the final evidence.

## Phase 3: User Story 1 — Check the right campaign offline (Priority: P1)

**Goal.** Deliver the first usable client product, including original agreements and an offline PDF. Covers FR-001 through FR-006 and FR-016.

**Independent test.** Start with the two real purchases from Phase 2, no studio, no service and no connection. A passes against brief A. Only B’s scope fails. Reversing the brief reverses the decision. A borrowed receipt, changed terms and altered PCM identify different causes. Export an unsuccessful report and inspect the original bytes.

### Review acceptance tests

- [X] T073 [P] [US1] Define a matrix for pass, fail and unknown with simultaneous faults, missing evidence and unrelated valid signatures. Assert stable target, reason, expected and actual values and deterministic result order. — `crates/verification/tests/report.rs`
- [X] T074 [P] [US1] Check three unique participants, rotated unknown keys, mismatched destinations, wrong roles, a known editor and one person mapped to multiple musician keys. Keep valid unknown signatures distinct from recognition. — `crates/verification/tests/identity.rs`
- [X] T075 [P] [US1] Exercise same-name campaigns, altered recipient, wrong use code, missing brief, exact period boundaries, ambiguity flag, revoked handoff and disagreement between private terms and the consent digest. — `crates/verification/tests/scope.rs`
- [X] T076 [P] [US1] Cover every flag independently and in combinations, including zero gain without mute permission, nondefault operations on muted tracks and an editor recognized by policy but absent from one grant. In a local scope test sign an alternate trim as kind 0 with an ephemeral approved editor key and one no-recut grant. Require ARRANGEMENT_MISMATCH even for equal PCM. Include the valid locked original and a mismatched commitment. — `crates/verification/tests/permissions.rs`
- [X] T077 [P] [US1] Specify stripped WAV alone, matching sidecar, mismatched audio, wrong project, different embedded evidence, malformed embedded data and duplicate sidecars. Assert no backup can silence a prior structural failure. — `crates/verification/tests/backup.rs`
- [X] T078 [P] [US1] Exercise JSON and readable output from the compiled binary. Assert exits 0 for pass, 1 for contradiction, 2 for incomplete and 3 for bad usage or I/O. Inspect stderr and stdout for sensitive fields. — `crates/cli/tests/verify.rs`
- [X] T079 [P] [US1] Run the same input corpus through native and browser bindings. Compare normalized context, finding order, exact sample position and overall status without ignoring any semantic difference. — `tests/parity/review.test.ts`
- [X] T080 [P] [US1] Design a fresh-profile file URL test with service workers blocked, networking disabled and request attempts captured. Load A and B, reverse the selection, remove the policy and inspect the unknown key fingerprint. — `tests/e2e/verifier.spec.ts`
- [X] T081 [P] [US1] Download pass, fail and unknown PDFs and individual originals offline. Extract text, verify the disclaimer and payment and policy fields, and hash the exact original UTF-8 bytes including CRLF. Check an unsupported glyph, mixed scripts, combining marks and long escaped fields without losing report text. — `tests/e2e/report.spec.ts`
- [X] T082 [P] [US1] Exercise cancelled pickers, empty files, over-limit media, corrupt evidence, stale comparison results, replacement input during verification and unsupported versions. Require recovery without page reload. — `tests/e2e/verifier-errors.spec.ts`

### Review domains and verdicts

- [X] T083 [US1] Parse the independent brief schema. Validate campaign and recipient IDs, intended use code, exact UTC use time and readable label. Enforce the external file and label bounds and prohibit media-provided defaults. Provide a local brief creation and validation helper in `crates/cli/src/brief.rs` so clients can save their own expected brief without opening a WAV. — `crates/verification/src/brief.rs`
- [X] T084 [US1] Finish role-scoped signer roster and dated snapshot validation. Check valid keys, identity and payout uniqueness, nonzero threshold structure, interval consistency and separately supplied validator bytes. Expose a local policy enrollment helper in `crates/cli/src/policy.rs` that takes separately reviewed deployment, roster and validator files. Round-trip a new ledger interval without changing the previous snapshot. Test independent enrollment of new session keys, reject automatic roster adoption and preserve historical trust profiles. — `crates/verification/src/policy.rs`
- [X] T085 [US1] Define structured checks, targets, status and reason enums and the v1 context. Represent unavailable values as null. Require structure, audio, recognition, signatures, scope and settlement to resolve before overall success. — `crates/verification/src/findings.rs`
- [X] T086 [US1] Resolve claimed musician and editor keys against role-specific entries. Present full fingerprints for unknown identities, fail a conflicting known payout and never trust names from the file. — `crates/verification/src/identity.rs`
- [X] T087 [US1] Recompute all private commitments and verify individual consent and edition signatures separately. Identify altered text, invalid signatures and wrong editor binding by slot. Preserve valid signatures on unchanged signed values. — `crates/verification/src/agreements.rs`
- [X] T088 [US1] Implement the delivery matrix and initial arrangement rule in Rust. Validate actual edit flags, usage period, editor, ambiguity and recipient. For any no-recut grant require identical fixed original recipes and compare the edition bytes exactly. Reject relabeled edits even with a mathematically valid signature. Expose the blocking slot and operation. — `crates/verification/src/permissions.rs`
- [X] T089 [US1] Combine ID checks with use code and inclusive-start, exclusive-end use windows. Evaluate acceptance at purchase separately. Block automatic approval when an applicable grant is invalid or requires human review. — `crates/verification/src/scope.rs`
- [X] T090 [US1] Select a single evidence payload, require byte equality when both exist and rerun all checks whenever a backup is supplied. Explain the limit of identifying a purchase from identical stripped PCM. — `crates/verification/src/backup.rs`
- [X] T091 [US1] Evaluate independent checks wherever inputs survive parsing. Prioritize contradiction over unknown, withhold a pass on any missing check and prevent an empty result set from passing. Sort by check, slot and reason. — `crates/verification/src/review.rs`
- [X] T092 [US1] Compute policy fingerprint, reviewed edition, actual master and transaction references. Separate claimed values from certified facts and distinguish requested use, purchase time and review generation time. — `crates/verification/src/context.rs`
- [X] T093 [US1] Complete the public verify interface with backup support, all optional inputs, actionable usage and correct exit precedence. Keep machine JSON on stdout, diagnostics on stderr and agreement text out of both. Register contract helper commands and add CLI tests for missing, malformed and valid brief and policy inputs. — `crates/cli/src/verify.rs`
- [X] T094 [US1] Expose the Rust review function plus digest, signature, permission and checked mono import operations to the browser. Review reconstructs internally. Return typed errors and avoid repeated PCM copies. T211 owns the separate studio waveform, playback render and audibility bindings. — `crates/wasm/src/lib.rs`
- [X] T095 [US1] Build native CLI and browser WASM from the same locked sources. Generate matching JavaScript glue and type declarations, check crate and CLI versions and produce `dist/stemproof.exe`. — `scripts/build-bindings.ps1`
- [X] T096 [US1] Run all reviewed fixtures through both runtimes, including unsupported schema, changed policy and successful A and B. Save any mismatched minimal case as a regression fixture before fixing the boundary. — `tests/parity/review.test.ts`

### Disconnected review experience

- [X] T097 [P] [US1] Define shared typography, high-contrast status colors, focus rings, spacing and compact numeric styles. Pair every status color with a word and symbol and respect reduced motion. Use Radix dialogs for keyboard and focus behavior and Tailwind utility classes for consistent spacing. — `packages/ui/src/theme.css`
- [X] T098 [P] [US1] Use bounded local file reads, cancel previous reads on selection change, validate file types from content and treat names and labels as text. Never follow a path or URL from a manifest. — `apps/verifier/src/files.ts`
- [X] T099 [P] [US1] Initialize the bundled WASM from memory in a disposable local worker. Bound verification time, return typed failures on traps or termination and release buffers between comparisons. — `apps/verifier/src/worker.ts`
- [X] T100 [P] [US1] Display recognizable shortened identifiers with the complete copyable value, keyboard reveal and an accessible copy success or failure message. Avoid confusing equal prefixes with equal keys. — `packages/ui/src/Fingerprint.tsx`
- [X] T101 [US1] Store selected brief, trust files and two review inputs only in memory. Invalidate both reports on external input changes and ignore late worker results using a monotonically increasing run ID. — `apps/verifier/src/session.ts`
- [X] T102 [US1] Provide separate file controls for the client brief, policy and validator snapshot plus an optional backup per WAV. Show project ID, intended use, policy date, hash and coverage before review. — `apps/verifier/src/TrustInputs.tsx`
- [X] T103 [US1] Support drag and drop and a keyboard file picker. Show loading, cancel, reset, evidence missing and unsupported states. Offer a backup action only where the WAV structure supports it. — `apps/verifier/src/ReviewInput.tsx`
- [X] T104 [US1] Show the overall result with six independent rows, slot-level details, expected and actual values and a suggested corrective action. Keep a wrong campaign visible even when all payments are valid. — `apps/verifier/src/Findings.tsx`
- [X] T105 [US1] Display the authenticated network, ledger, transaction, purchase time and three ordered amounts with recipients. Distinguish an unverified claim from a matched transfer and omit any offline account-creation assertion. — `apps/verifier/src/Payments.tsx`
- [X] T106 [US1] Display exact signed text as inert preformatted content alongside identity, price and permissions. Keep unverified originals visibly marked and provide per-slot fingerprint inspection. — `apps/verifier/src/Agreements.tsx`
- [X] T107 [US1] Place A and B under one independent brief. Show whether PCM matches, highlight only conflicting fields and re-evaluate both on a brief switch. Keep each report attached to its own edition. — `apps/verifier/src/Compare.tsx`
- [X] T108 [US1] Connect input, review, comparison and local playback. Provide a clear local-only mode indicator, privacy and proof limits, empty state and full reset. Avoid auto-selecting a campaign or loading wallet code. — `apps/verifier/src/App.tsx`

### Reports, packaging and independent sign-off

- [X] T109 [P] [US1] Build an immutable report view from the selected run with brief, recipient, edition, contributors, per-slot permissions, financial facts, policy fingerprint, backup status and unresolved findings. — `apps/verifier/src/report/model.ts`
- [X] T110 [P] [US1] Expose one safe text filename per slot, original byte hashes and explicit verification status. Never inject display names into paths or silently normalize agreement bytes. — `apps/verifier/src/report/originals.ts`
- [X] T111 [P] [US1] Bundle licensed local fonts with a printable ASCII fallback. Detect unsupported glyphs, shaping and direction controls. Encode each affected field as labeled Unicode code points according to the review contract and keep all original bytes available. — `apps/verifier/src/report/fonts.ts`
- [X] T112 [US1] Use pdf-lib and fontkit locally. Paginate long text, wrap IDs without losing characters, repeat section headings and keep status and reason together. Include the required limits on copyright, sample clearance and distributor acceptance. Paginate escaped fields between code point tokens and preserve the complete sequence. — `apps/verifier/src/report/pdf.ts`
- [X] T113 [US1] Wire PDF, structured JSON and original agreement downloads to the current completed review. Permit failed and incomplete reports, disable stale exports and revoke temporary URLs after use. — `apps/verifier/src/ReportActions.tsx`
- [X] T114 [US1] Produce `dist/verifier.html` as a self-contained classic bundle with inline styles, fonts, WASM and worker bytes. Add a build-time script hash, prohibit remote connections and permit only the local resources needed for playback and computation. Bundle the dedicated worker with all dependencies inline. Inspect the output for unresolved imports and remote links before testing. — `scripts/build-offline.ts`
- [X] T115 [US1] Run from a copied HTML file in an empty profile without a server. Reject attempted network or extension dependencies and confirm the page still works after the original build directory is made unavailable. — `tests/e2e/verifier.spec.ts`
- [X] T116 [US1] Open downloaded reports from both campaigns and a missing-policy run. Check page breaks, Unicode, full hashes, dates, all three payments and preservation of every failure. Compare downloaded originals byte for byte. Round-trip escaped tokens back to their original code points and confirm the PDF remains exportable. — `tests/e2e/report.spec.ts`
- [X] T117 [US1] Record a cold offline review on the second machine using separately delivered trust files. Require A to pass, B to fail scope alone, the reverse under B, and explicit outcomes for tampered audio, terms, borrowed receipt, unknown key and missing brief. — `docs/acceptance/us1.md`

**Checkpoint.** A first-time reviewer can explain the decision from the downloaded HTML alone. The native CLI agrees on every finding. A missing trust profile never produces a pass.

## Phase 4: User Story 2 — License and pay three contributors together (Priority: P1)

**Goal.** Let three musicians set terms and prices and sign a single order. Let a producer approve it once and recover a verified receipt. Covers FR-007 through FR-012 and the checkout side of FR-005.

**Independent test.** Use a fresh project, three controlled musicians, one new destination and one authorized testnet payer. Observe exactly three 2 XLM payouts. Reopen after an interrupted approval. Reject a bad last payout during preflight. Separately demonstrate third-call rollback in a controlled host test. Compare balances and markers and resume proof collection without another payment.

### Checkout and recovery acceptance tests

- [X] T118 [P] [US2] Test two or four items, invalid slot order, wrong address type, self-payment, repeated musician, source or destination, zero price, arithmetic bounds and expiry at the exact ledger second. — `contracts/checkout/src/test_validation.rs`
- [X] T119 [P] [US2] Test wrong, partial and missing authorization, mutated signed arguments, final payout error, retry of a corrected order, duplicate invocations and a reused ID with a different digest. Assert no partial effects. — `contracts/checkout/src/test_atomicity.rs`
- [X] T120 [P] [US2] Exercise persistent marker reads after archival and restoration with controlled ledger advancement. Require a duplicate to remain blocked and a missing restore list to fail safely. — `contracts/checkout/src/test_storage.rs`
- [X] T121 [P] [US2] Generate disposable keys at runtime. Test wrong passphrase, corrupted tag, wrong role, substituted public key, malformed keyfile and failure to unlock an unrelated file. Ensure no key bytes appear in snapshots. — `apps/studio/src/keys/keyfile.test.ts`
- [X] T122 [P] [US2] Round-trip a musician quote, frozen offer and consent. Swap slot or source, change one character of terms, reorder an item and rotate the campaign. Require stale signatures to be discarded. Require correct quote-domain signatures, rejection of replaced private commitments and reissued consents after a quote change. Cover fixed-recipe display, inconsistent approvals and a quote used as payment authority. — `apps/studio/src/offers/exchange.test.ts`
- [X] T123 [P] [US2] Define accept and reject vectors for a payer-signed plain invocation, altered fee, source override, wrong network, memo, fee bump, muxed payout, duplicate operations, wrong authorization and changed bounds. — `packages/stellar/src/transaction.test.ts`
- [X] T124 [P] [US2] Simulate browser restart before signing, before sending, after send and during capture. Test quota exhaustion, conflicting tabs, a stale wallet response and a user cancellation. Assert no broadcast without durable state. Simulate a lost registration response, expiration while waiting, a crash just before send and a close immediately after send. Test the recovery file bounds, conflicting duplicate attempts, wrong profiles and forged imported status. — `apps/studio/src/orders/journal.test.ts`
- [X] T125 [P] [US2] Model missing RPC history, an archived marker, duplicate transaction result, expired bounds, digest conflict and an earlier successful attempt. Require positive evidence before retry. — `apps/studio/src/orders/reconcile.test.ts`
- [X] T126 [P] [US2] Test empty PUT idempotency, status and bundle reads, null response fields, wrong methods, invalid profile or hash, unauthorized origins, rate limits and every specified error status. Expect durable pending_rpc registration before the hash appears on RPC. Cover 409 blocked jobs and idempotent restoration of unobserved jobs. — `apps/receipt-service/test/api.test.ts`
- [X] T127 [P] [US2] Use temporary SQLite and a controlled clock to reproduce checkpoint delay, Retry-After, interruption, worker restart, expired lease, stale job and retention cleanup without waiting on an archive. Exercise an unobserved hash at 24 and 48 hours and a captured purchase whose metadata must survive both timers. — `apps/receipt-service/test/worker.test.ts`
- [X] T128 [P] [US2] Construct a v2 bundle from saved v4 metadata and archived transactions after RPC retention. Reject altered operation index, unsupported metadata, missing events and wrong network. — `apps/receipt-service/test/recovery.test.ts`
- [X] T129 [P] [US2] Use disposable keys and a controlled wallet for quote revision, order approval, wallet refusal, duplicate clicks, registration failure and interrupted responses. Assert no actual payment or verified settlement from mock data. Use a separate read-only genuine replay case for verified outcomes. — `tests/e2e/licensing.spec.ts`
- [X] T130 [P] [US2] Use unique canary strings in names, agreements and local-only state. Inspect public XDR, service requests, logs and export inventories for leaks without snapshotting secrets. — `tests/e2e/no-secrets.spec.ts`

### Contract readiness, keys and collaborator exchange

- [X] T131 [US2] Run the extended host suite. Finalize stable contract errors and authorization checks, regenerate bindings and compare the tested WASM with the enrolled deployment. If bytes change, redeploy on testnet and regenerate affected purchases and policy. Register each new host test with the contract crate and verify it is listed by the runner. — `contracts/checkout/src/lib.rs`
- [X] T132 [US2] Implement a versioned encrypted key file with validated fixed parameters and a bounded size. Bind role and raw public key as authenticated data. Reject unrecognized versions or unbounded work factors before decryption. — `apps/studio/src/keys/keyfile.ts`
- [X] T133 [US2] Generate local Ed25519 keys and wrap PKCS#8 with AES-256-GCM, random 16-byte salt, 12-byte IV and 128-bit tag using PBKDF2-HMAC-SHA256 at 600,000 iterations. Never persist plaintext key material. — `apps/studio/src/keys/crypto.ts`
- [X] T134 [US2] Require a strong confirmed passphrase, test the unlocked key against its public fingerprint, import a non-exportable signing key and clear references on lock, inactivity and tab exit. Handle missing offline crypto support explicitly. — `apps/studio/src/keys/session.ts`
- [X] T135 [US2] Provide separate musician and editor key creation, encrypted download, reopen, fingerprint comparison and lock actions. Verify a saved file can be reopened before first use. Explain recovery limits and keep wallet secrets out of the flow. — `apps/studio/src/keys/KeyManager.tsx`
- [X] T136 [US2] Create and migrate Dexie tables for projects, PCM blobs by digest, orders, attempts, proofs and edition references. Isolate epochs and deployments. Test upgrade and failed writes. Own schema only. T147 owns the sole online source import and storage path. — `apps/studio/src/orders/db.ts`
- [X] T137 [US2] Implement allowed transitions from draft through collecting signatures, approval, pending, reconciling, failed, collecting evidence and ready. Reject regressions from settled states and retain attempt history. Distinguish signed but unsent, acknowledged registration and send started. Do not infer payment from collector status. — `apps/studio/src/orders/state.ts`
- [X] T138 [US2] Convert XLM display strings to integer stroops with BigInt. Reject negatives, exponent forms, fractions beyond seven places and out-of-range sums. Render 20,000,000 stroops as 2 XLM and three as 6 XLM. — `apps/studio/src/orders/money.ts`
- [X] T139 [US2] Create random order and project IDs, capture recipient, editor, authorized use, payer and network, and distinguish use periods from acceptance deadlines. For restricted orders provide a pre-consent initial recipe selector with per-track values and checked duration using the shared Rust recipe rules. Musicians generate their own term salts. — `apps/studio/src/orders/project.ts`
- [X] T140 [US2] Implement the private preliminary request and signed stemproof/quote/1 file in the checkout contract. Each musician selects price and deadline, salts their terms and signs the quote digest. Validate bounded JSON, slot, source, approved identity, context, expiry, commitment and signature on producer import. Require explicit replacement on conflict. — `apps/studio/src/offers/quote.ts`
- [X] T141 [US2] Check common project data, distinct collaborators, three source digests, matching roster and allowed destinations. Freeze the ordered public items and retain the digest as the identity of the consent round. If any musician denies recuts, require the same valid kind-0 arrangement in all three quotes. Otherwise require null. Request renewed quotes before freezing if this changes. — `apps/studio/src/offers/freeze.ts`
- [X] T142 [US2] Encode and parse `stemproof/offer/1` and `stemproof/consent/1` with only the recipient's private preimage and the required public data. Enforce schema, size, own slot, exact signatures and order digest on return. — `apps/studio/src/offers/exchange.ts`
- [X] T143 [US2] Let a musician select their source separately, compare its digest, inspect network, payer, project, recipient, editor, permissions, all public amounts and exact agreement, then sign only after explicit approval. Show the approved arrangement and identify a fixed purchase before accepting any consent. Explain the effect of a changed arrangement. — `apps/studio/src/offers/MusicianReview.tsx`
- [X] T144 [US2] Sign raw consent digest bytes with the unlocked musician key. Validate the signature locally through WASM before offering the response file. Reject a mismatched key, stale deadline or altered commitment. — `apps/studio/src/offers/sign.ts`
- [X] T145 [US2] Present per-part awaiting, signed, invalid, stale and expired states with reasons. Import responses out of order into the correct slots, ignore exact duplicates and block conflicting replacements. — `apps/studio/src/offers/ConsentBoard.tsx`
- [X] T146 [US2] Invalidate the entire consent round when a signed field changes. Preserve prior attempts, block edits during unresolved payment and obtain a fresh ID only after resolving previous attempts. Never overwrite a settled purchase. — `apps/studio/src/offers/revise.ts`
- [X] T147 [US2] Wire the project form, quote and consent exchange and source preview. Establish the single shared reader in `apps/studio/src/media/import.ts` over T094, and the sole online Dexie adapter in `apps/studio/src/media/sourceStore.ts` over T136. Validate size, format and digest before persisting. Test invalid replacements. Keep offline reads independent of Dexie. — `apps/studio/src/orders/ProjectForm.tsx`

### Payer approval, submission and exactly-once recovery

- [X] T148 [P] [US2] Resolve immutable deployment profiles by epoch. Check passphrase, ledger protocol, native asset ID and approved checkout before constructing any order. Refuse mismatches and disable public spending by default. — `packages/stellar/src/network.ts`
- [X] T149 [P] [US2] Load Stellar Wallets Kit and Varial only in the online studio. Request account access on user action, expose account and network changes and discard stale sessions on disconnect. — `packages/stellar/src/wallet.ts`
- [X] T150 [P] [US2] Implement a durable append-only attempt history indexed by profile and transaction hash. Store order digest, sequence, time bounds, current state and timestamps atomically. Refuse silent replacement of an existing hash. — `apps/studio/src/orders/journal.ts`
- [X] T151 [P] [US2] Map wallet refusal, failed simulation, authorization, grant expiry, duplicate order, digest conflict, failed transfer and unknown RPC outcome to distinct stable reasons. Avoid claiming a specific failing musician when the host cannot establish it. — `packages/stellar/src/errors.ts`
- [X] T152 [US2] Construct one payer-source invoke transaction using generated bindings and exactly three signed items. Select finite bounds before the earliest acceptance deadline and avoid memo, fee bump, muxing and alternate source. Cap remaining transaction validity at 15 minutes for the pre-registration window. — `packages/stellar/src/build.ts`
- [X] T153 [US2] Inspect restore requirements, resource estimates, reserve constraints, authorization entries and proposed fee. Stop on failed simulation, insufficient funds or stale network state. Never submit an extra operation implicitly. — `packages/stellar/src/simulate.ts`
- [X] T154 [US2] Decode the final body, nested SAC calls, fee, bounds and sequence independently of UI state. Match the reviewed order byte for byte and reject extra authorization, unexpected contracts and changed payees. — `packages/stellar/src/inspect.ts`
- [X] T155 [US2] Show names, recordings, readable agreements, keys, deadlines, destinations, exact prices, total, network and estimated fee. Flag fresh account eligibility separately and require a new review after any material change. — `apps/studio/src/orders/CheckoutReview.tsx`
- [X] T156 [US2] Acquire an exclusive per-order claim in IndexedDB before wallet access. Guard against concurrent tabs and repeated clicks. Resolve orphaned locks through reconciliation and reject stale callbacks by attempt ID. — `apps/studio/src/orders/lock.ts`
- [X] T157 [US2] Persist the reviewed transaction candidate and hash before wallet interaction. On refusal leave approval available. After signing verify the same payer, authorization, body and hash. Ignore a late response to a superseded request. — `apps/studio/src/orders/approve.ts`
- [X] T158 [US2] Persist signed_unsent before contacting the collector. Require a durable PUT acknowledgement through an injected registration interface, then recheck body, lock and time bounds. Persist send_started before broadcasting once. Missing acknowledgement blocks sending. A previously confirmed job or ambiguous send triggers reconciliation. Use a controlled adapter until T184. — `apps/studio/src/orders/submit.ts`
- [X] T159 [US2] Poll transaction status with bounded waits and cancellation. Validate profile, hash and invocation before using any response. Return explicit applied success, conclusive failure or unresolved state. — `packages/stellar/src/lookup.ts`
- [X] T160 [US2] Immediately persist confirmed ledger, signed envelope, result XDR, result-meta XDR, fee and original hash. Summarize three actual transfers separately from fees. Display creation only with observed account evidence. — `apps/studio/src/orders/capture.ts`
- [X] T161 [US2] Read the persistent payer and order marker through a simulated settled call. Handle archived state and restoration errors. Distinguish absent, matching, conflicting and inconclusive records. — `packages/stellar/src/marker.ts`
- [X] T162 [US2] When a matching marker survives but local history is missing, locate the original successful invocation in its ledger by payer, order ID and digest. Reject ambiguous matches and retain payment lock on missing history. — `packages/stellar/src/recoverHash.ts`
- [X] T163 [US2] Check every saved hash, bounds and marker on reopen and before any retry. Resume the successful order, block conflicting IDs and preserve uncertain attempts. Never treat NOT_FOUND or a timeout alone as failure. Handle a lost registration reply by looking up the same job. Never rebroadcast imported attempts. Require deliberate resume for a local signed but unsent attempt after restart. — `apps/studio/src/orders/reconcile.ts`
- [X] T164 [US2] Allow an unchanged retry only after conclusive failure or expiration with settlement excluded. Revalidate consents, re-simulate, show a new fee and require renewed approval. Replace changed grant sets through a fresh consent round. — `apps/studio/src/orders/retry.ts`
- [X] T165 [US2] Implement the private stemproof/recovery/1 schema and limits from the receipt contract. Verify profiles, grants, decoded envelopes, signatures, bounds, hashes and result consistency before atomic merge. Treat imported status as untrusted, refuse conflicts and reattach sources by digest. Test splitting snapshots, malformed records, over-limit input and no sending on import. — `apps/studio/src/orders/recoveryFile.ts`
- [X] T166 [US2] List local orders with status, profile, date, transaction reference and last checked time. Provide resume, import, journal download and evidence retry with clear restrictions on when payment is available. — `apps/studio/src/orders/OrderHistory.tsx`
- [X] T167 [US2] Distinguish awaiting wallet, pending, reconciling, failed, paid while collecting evidence and ready offline. Keep the hash and fee visible after outages. Never show a second pay action on a confirmed purchase. Show a distinct waiting-for-registration state with payment unsent, no fee and a deliberate retry of registration only. — `apps/studio/src/orders/PaymentStatus.tsx`

### Receipt collection API and worker

- [X] T168 [P] [US2] Parse an allowlist of checkout IDs, RPC and archive endpoints, network names and epochs. Validate deployment settings at startup, disallow client-supplied endpoints and keep credentials out of reports. — `apps/receipt-service/src/config.ts`
- [X] T169 [P] [US2] Create the unique profile and hash constraint, job state, public capture fields, lease expiry, attempts, next wake time, reason, completion time and bounded bundle storage. Index due jobs and retention dates. — `apps/receipt-service/src/migrations/001_jobs.sql`
- [X] T170 [P] [US2] Log bounded request ID, job state, elapsed time and categorized failures. Redact remote request headers, RPC credentials and raw payloads. Test redaction against the canary corpus. — `apps/receipt-service/src/logging.ts`
- [X] T171 [P] [US2] Calculate a retry delay from 5 to 120 seconds while honoring longer upstream Retry-After values. Distinguish temporary unavailability, unsupported input and permanent contradictions. — `apps/receipt-service/src/backoff.ts`
- [X] T172 [US2] Initialize SQLite and migrations on a persistent volume. Atomically upsert duplicate jobs, claim at most one lease per job, resume after restart and prevent stale workers overwriting newer completion. Commit registration before replying, including before RPC visibility. Test a restart immediately after acknowledgement. — `apps/receipt-service/src/store.ts`
- [X] T173 [US2] Poll a preregistered hash even when the studio has closed. Keep it pending while absent. Persist metadata only for the matching successful network, checkout and operation. Block unrelated or failed transactions, preserving the distinction between a missing hash and proved failure. — `apps/receipt-service/src/capture.ts`
- [X] T174 [US2] Invoke the pinned binary directly with fixed arguments for profile, RPC, invocation hash at index zero and transaction set. Bound runtime, concurrent jobs, stdout and stderr. Remove incomplete output on cancellation. — `apps/receipt-service/src/exnode.ts`
- [X] T175 [US2] Wait until both ledger N and its successor are available. Distinguish a checkpoint boundary, throttling, temporary archive failure and unsupported records. Delay collection without any payment-side operation. — `apps/receipt-service/src/archive.ts`
- [X] T176 [US2] Build a transaction-set bundle for the exact archived ledger and hash when RPC metadata has expired. Populate only the single invocation claim from saved v4 Soroban return and operation-zero committed events. Refuse missing metadata. Exercise the same reconstruction with a portable offline tool for producers who possess only their own journal and archived transaction set. — `apps/receipt-service/src/recover.ts`
- [X] T177 [US2] Implement pending_rpc, waiting_archive, assembling, available and blocked transitions. Keep verified job inputs stable, publish only complete bounded JSON atomically and recover expired leases after a crash. — `apps/receipt-service/src/worker.ts`
- [X] T178 [US2] Expire completed service copies after 14 days using the completion timestamp. Preserve active work, support later recollection and prove cleanup cannot affect studio-owned downloads. Apply the separate 24-hour unobserved and 48-hour cleanup rules to abandoned registrations only. — `apps/receipt-service/src/retention.ts`
- [X] T179 [US2] Implement the two receipt status routes. Validate empty PUT, allowed profile and canonical hash. Acknowledge durable registration before broadcast with 202 and the job state. Return 200 for existing completion, 409 for blocked jobs and honor the unobserved re-arm rule. GET returns the specified status representation. — `apps/receipt-service/src/api.ts`
- [X] T180 [US2] Implement the bundle suffix GET with application/json, size limits and 409 while unavailable. Return 400, 404, 429 and 503 for the documented conditions, including useful retry headers when applicable. — `apps/receipt-service/src/api.ts`
- [X] T181 [US2] Wire Hono, SQLite and one bounded worker. Enforce allowed origins, request size and rate limits, timeouts and methods. Handle graceful shutdown, lease release and readiness without exposing configuration. — `apps/receipt-service/src/server.ts`
- [X] T182 [US2] Build a minimal pinned Node 24 runtime with the verified exnode binary. Run without elevated privileges, mount only required state and writable temporary storage and exclude secrets and private media from context. — `apps/receipt-service/Dockerfile`
- [X] T183 [US2] Run the service with a durable SQLite volume and explicit testnet profile. Restart during assembly and verify the existing job resumes. Document service URL, local ports and runtime configuration. Verify failure on a missing or unwritable data volume instead of losing state on restart. — `compose.yaml`

### Studio evidence integration and live acceptance

- [X] T184 [US2] Submit only profile and transaction hash, validate status schemas and content length, bound streamed bundle reads and support cancellation. Never upload local grant preimages or recovery journals. Connect the real registration adapter to T158. Verify a lost acknowledgement cannot cause a broadcast or a new transaction. — `apps/studio/src/receipts/client.ts`
- [X] T185 [US2] Persist the job reference, resume on startup and honor retry delays. Show stalled progress after 15 minutes, allow manual recollection and distinguish service availability from successful verification. — `apps/studio/src/receipts/collect.ts`
- [X] T186 [US2] Run the shared Rust settlement algorithm locally with the frozen purchase and independent profile before storing a verified proof. Reject a malicious or stale service response even when it reports availability. — `apps/studio/src/receipts/verify.ts`
- [X] T187 [US2] Offer local import of a previously saved proof and a recovery path from journal metadata plus an archive bundle. Recreate the claim locally and recheck it. Explain which data are missing when recovery is impossible. — `apps/studio/src/receipts/Recovery.tsx`
- [X] T188 [US2] Present the exact transaction, purchase time and transfer details after verification. Provide a private bundle download and continue to the studio. Revalidate persisted evidence on reopen after policy changes. — `apps/studio/src/receipts/ReceiptPanel.tsx`
- [X] T189 [US2] Wire contributor roles, wallet, order history, payment and receipts through a resumable studio flow. Keep fixture mode and live mode visibly separate and require deliberate entry into live mode. Include estimated costs before the only approval control and use testnet by default. — `apps/studio/src/App.tsx`
- [X] T190 [US2] Run disposable-key browser signing with controlled transport. Close immediately before and after sending. Verify a durable job, at most one simulated submission and no automatic replacement. In a separate genuine read-only replay test, verify only the historical order and reject its receipt for the fresh order. — `tests/e2e/licensing.spec.ts`
- [X] T191 [US2] Stop and restart the real local collector around an injected checkpoint delay. Assert duplicate PUTs share one job, interrupted output stays unavailable and no service operation requests a wallet. Restart after registration but before RPC visibility and demonstrate collection without reopening a tab. — `tests/e2e/receipt-service.spec.ts`
- [X] T192 [US2] Expose the guarded opt-in testnet runner. Require separate wallet approval and fresh operator-held keys. Check verified balance changes, fees and marker. Verify a known invalid third payout never reaches signing. Report controlled host rollback separately from network results. — `scripts/test-testnet.ps1`
- [X] T193 [US2] Run a live testnet purchase to a fresh recipient and close immediately after submission. Verify the collector captured metadata independently, then reconcile and verify the receipt without another approval. Save the reference, payments, fee and marker. Pair the preflight rejection and host rollback evidence from T046 without mislabeling either. — `docs/acceptance/us2.md`

**Checkpoint.** The producer can repeat the flow with original files and new identities. A confirmed payment stays paid through worker and browser restarts. Readiness requires local verification.

## Phase 5: User Story 3 — Deliver a playable master (Priority: P1)

**Goal.** Turn a verified purchase into a playable private production file, permitted listening copy and matching backup. Covers FR-004, FR-013, FR-014, FR-015 and FR-016.

**Independent test.** Import a completed order, source recordings and an authorized editor key. Exercise all four edit controls. Play both copies in two ordinary players and compare exact PCM. Strip evidence, restore by sidecar and repeat with one grant forbidding source handoff.

### Production and delivery acceptance tests

- [X] T194 [P] [US3] Property-test source lengths, trim boundaries, offset and master end arithmetic, mute, zero gain, max gain and zero-length rejection. Compare against a small independent integer reference mixer. — `crates/audio/tests/arrangement.rs`
- [X] T195 [P] [US3] Define examples for a muted track, a silent selected region, gain rounded to silence and two active tracks cancelling in the mix. Separate each part's contribution from the final waveform. Assert signed half-ties, rounding to zero, mutually cancelling active tracks, zero gain and muted priority under the isolated-track definition. — `crates/audio/tests/audibility.rs`
- [X] T196 [P] [US3] Parse clean exports independently, assert exactly fmt and data chunks and compare every PCM byte with the private edition. Scan for injected source metadata, terms, proof and key canaries. — `crates/package/tests/listening.rs`
- [X] T197 [P] [US3] Verify identical payload bytes between private WAV and backup, correct padding of odd data and safe rejection of damaged or oversize exports. Test recovery after stripping all non-audio chunks. — `crates/package/tests/sidecar.rs`
- [X] T198 [P] [US3] Check frame-accurate editing, independent tracks, drag clamping, numeric entry, undo, redo, dirty state and invalidation of signatures and cached output. Assert no mutation of the paid order. — `apps/studio/src/timeline/store.test.ts`
- [X] T199 [P] [US3] Test the full matrix of listening, private WAV and backup with a mismatched recipient, one restricted musician, invalid proof, changed agreement, disallowed trim and ambiguous grant. Exercise all four rows of the delivery matrix, a missing distribution bit with source permission present, an uncertain handoff alone, a conflicting grant recipient and human review. — `apps/studio/src/export/eligibility.test.ts`
- [X] T200 [P] [US3] Exercise the full timeline and compare preview frames against the native renderer with disposable local sources. Use the original saved signed edition for byte comparisons. Reserve new verified export against a real purchase for the separately authorized run. — `tests/e2e/studio.spec.ts`
- [X] T201 [P] [US3] In clean browser tests verify and download existing signed artifacts and exercise denial conditions without a live key. In a separate operator-run case export all three files afresh and test stripped PCM plus sidecar in the independent app. Assert each delivery matrix outcome independently. — `tests/e2e/delivery.spec.ts`

### Recording, arrangement and playback

- [X] T202 [P] [US3] Extend the T147 importer with actionable error presentation for unsupported input, oversized files and metadata-only changes. Verify studio and contributor views reuse identical validated PCM. Do not add a second reader. — `apps/studio/src/media/import.ts`
- [X] T203 [P] [US3] Compute bounded per-bucket min and max samples from actual PCM including final partial buckets. Match impulse peaks and alternating extremes at different waveform resolutions. — `crates/audio/src/peaks.rs`
- [X] T204 [P] [US3] Classify muted first, then silent if every isolated Q16 contribution rounds to zero and active otherwise. Check cancellation, zero gain and silent trims. Count clipped master frames before saturation. Only label verified transfers paid. — `crates/audio/src/audibility.rs`
- [X] T205 [P] [US3] Convert between sample indices, duration labels, waveform coordinates and Q16 gain. Clamp numeric controls to valid ranges and ensure repeated display conversions never alter stored frames. — `apps/studio/src/timeline/units.ts`
- [X] T206 [US3] Extend the T147 source repository with grant-to-digest linking and reattachment. Preserve the prior valid blob during failed replacement, rehash new bytes and reject mismatches. Reuse the T136 database schema. — `apps/studio/src/media/sourceStore.ts`
- [X] T207 [US3] Store master duration and three independent integer track records in Zustand. Initialize paid and draft sessions separately. Keep playback position and transient selection outside signed data. — `apps/studio/src/timeline/store.ts`
- [X] T208 [US3] Implement mute, start-frame change, in and out trim, gain and reset with checked bounds and permission feedback. Clamp gestures without silently trimming another part. Treat zero gain as mute for rights checks. — `apps/studio/src/timeline/commands.ts`
- [X] T209 [US3] Coalesce drag moves into one undoable command. Support redo, restore last saved state and invalidate derived PCM, pending export and signature on any actual recipe change. — `apps/studio/src/timeline/history.ts`
- [X] T210 [US3] Persist the versioned draft recipe, source references and order association. Restore after reload, revalidate constraints and show actionable missing-source or quota errors without losing the last good draft. — `apps/studio/src/timeline/save.ts`
- [X] T211 [US3] Own the only public studio bindings for peaks, playback rendering and audibility. Reuse the native renderer used internally by review. Return checked PCM and labels without browser remixing or duplicate entry points. — `crates/wasm/src/audio.rs`
- [X] T212 [US3] Render snapshots away from the main thread. Transfer bounded buffers, discard outdated results after rapid edits, release old data on close and attach master hashes to the originating recipe revision. — `apps/studio/src/audio/renderWorker.ts`
- [X] T213 [US3] Build a two-channel 48 kHz Web Audio buffer from rendered samples. Start only after a user gesture. Support pause, seek, restart and end-of-track without playing overlapping stale sources. — `apps/studio/src/audio/preview.ts`
- [X] T214 [US3] Drive the playhead from audio context time and the starting frame. Rebase it on seek or new render, handle suspended contexts and stop on project change, unmount or device loss. — `apps/studio/src/audio/transport.ts`
- [X] T215 [US3] Draw high-DPI waveform peaks in Canvas 2D with real offsets, trim bounds, muted treatment and active range. Recompute viewport buckets on resize and align all tracks to the same ruler. — `apps/studio/src/timeline/Waveform.tsx`
- [X] T216 [US3] Show each musician, slot, fixed price, permission summary, mute state and active or paid-but-silent label. Provide visible controls and accessible alternatives to dragging both trim edges and the entrance. — `apps/studio/src/timeline/Track.tsx`
- [X] T217 [US3] Show elapsed and full duration, play and pause, seek, reset and clipping feedback. Keep keyboard shortcuts out of text fields. Disable playback gracefully while a render is unavailable. — `apps/studio/src/timeline/Transport.tsx`
- [X] T218 [US3] Compose the three-track timeline with project identity, order state and delivery controls. Support narrow desktop widths and zoom without covering controls. Keep the paid order stable when the arrangement changes. Connect this view to the online entry and the purchased order. Retain pre-checkout preview for unsigned projects without allowing verified export. — `apps/studio/src/timeline/Studio.tsx`
- [X] T219 [US3] Exercise rapid edits while playing, resume from a saved draft and compare the final displayed positions and PCM against the native CLI. Confirm no timer, audio node or worker survives closing the project. — `tests/e2e/studio.spec.ts`

### Authorized edition and file delivery

- [X] T220 [US3] Apply T088 decisions to the delivery matrix in media.md for listening, private and backup outputs. Preserve every blocking slot. Require explicit distribution for any delivery. A lack of handoff alone leaves only a permitted clean copy. Expose decisions and completed writers through the studio bindings. — `crates/verification/src/delivery.rs`
- [X] T221 [US3] Require a verified purchase, unchanged sources and allowed edits. Respect a listening-only license while denying raw sources and evidence backup when any contributor withholds handoff. Recheck immediately before writing. — `apps/studio/src/export/eligibility.ts`
- [X] T222 [US3] Freeze the exact arrangement revision, edition kind, order digest and receipt. Render final PCM through WASM, compare the preview revision and show editor, purchase, recipient, use and master fingerprint for confirmation. For restricted purchases open the initial arrangement read-only and recheck byte equality at export. Route alternate arrangements to a new consent round. — `apps/studio/src/export/prepare.ts`
- [X] T223 [US3] Unlock the approved local editor key, sign the native edition digest and verify it again. Reject an unrelated key or a state change during the prompt. Never include the secret or wrapped key in any output. — `apps/studio/src/export/signEdition.ts`
- [X] T224 [US3] Assemble the v1 manifest, permitted sources, signed edition and complete verified bundle. Write the private WAV with the PCM first, then stpf. Enforce all caps before allocating output buffers. — `crates/package/src/private.rs`
- [X] T225 [US3] Create the listening file from the final PCM alone. Emit only the standard PCM headers and audio, remove inherited metadata and make the data bytes identical to the private master. — `crates/package/src/listening.rs`
- [X] T226 [US3] Export the exact stpf payload to a standalone .stpf file after the same handoff check as private WAV. Bind the displayed backup name to edition information without inserting private campaign names. — `crates/package/src/sidecar.rs`
- [X] T227 [US3] Reopen newly generated private files through the independent review function with the chosen external inputs before labeling them verified. Check the backup against stripped PCM and the clean copy against the master. — `apps/studio/src/export/validate.ts`
- [X] T228 [US3] Offer independently enabled downloads with recipient, size, included data and handling guidance. Explain that a private WAV and backup contain recoverable source recordings and agreements. Offer a listening-only result when all three allow distribution but at least one withholds handoff. — `apps/studio/src/export/DeliveryPanel.tsx`
- [X] T229 [US3] Use safe filenames including shortened edition identifiers. Revoke object URLs, report cancellation and memory errors and allow another export from the same verified purchase. Do not assume a download was saved. — `apps/studio/src/export/download.ts`
- [X] T230 [US3] Persist edition digest, recipe, master hash and original purchase reference separately from the editable draft. Reopen an edition without invalidating the original or changing the payment state. Connect all export actions and verify that cancellation cannot create an apparent completed edition. — `apps/studio/src/export/editions.ts`
- [X] T231 [US3] Generate the official matching backup and `fixtures/masters/stripped.wav` using the completed delivery path. Verify all sample files against the fixture index and publish no key or private recovery export. — `fixtures/masters/a.stpf`
- [X] T232 [US3] Run 15-second exports through both ordinary players and the cold verifier. Record matching PCM digests and backup recovery. Demonstrate that a listening-only grant blocks both private downloads and a mismatched backup never passes. Use an operator-controlled testnet purchase and separate editor key for new exports. Keep only the resulting cleared files and public verification evidence. — `docs/acceptance/us3.md`

**Checkpoint.** The timeline, saved draft, preview and signed master agree. The clean file contains no private chunks. A single restricted grant blocks private WAV and sidecar while preserving permitted listening delivery.

## Phase 6: User Story 4 — Make a permitted recut (Priority: P2)

**Goal.** Produce a signed six-second revision offline under the same purchase. Covers FR-003, FR-013, FR-014 and FR-015.

**Independent test.** Start with an authorized 15-second package, independently issued brief and policy and the editor’s separately held key. Disconnect before opening the tools. Create and review a six-second cut. Repeat with an unauthorized key and grants that prohibit trimming or recutting.

### Recut acceptance tests

- [X] T233 [P] [US4] Use ephemeral signatures for isolated recipe checks, including a relabeled original, mixed initial commitments and denied trim or recut. Verify an immutable genuine parent and pre-signed recut in the replay suite. Compare original purchase time, grant bytes and edition digests. — `crates/verification/tests/recut.rs`
- [X] T234 [P] [US4] Import a valid production WAV and a stripped WAV with matching backup. Reject unsigned data, incomplete trust, altered receipt, misbound sources and a listening-only copy without evidence. — `apps/studio/src/recut/import.test.ts`
- [X] T235 [P] [US4] Test the first, middle and last six seconds, tracks crossing either cut edge, a track with no overlap and invalid intervals. Match every recut sample against the selected range of the original render. — `apps/studio/src/recut/cut.test.ts`
- [X] T236 [P] [US4] In CI open a pre-signed original and recut independently in a clean disconnected profile. Test local signing with disposable keys in isolation. Reserve the uninterrupted unlock, recut, export and review journey for an authorized operator using a fresh purchase. Monitor network and wallet requests in both runs. — `tests/e2e/recut.spec.ts`
- [X] T237 [P] [US4] Try a recognized but unauthorized key, another recipient, a grant expiring between reviews, a newly requested campaign and human-review-only terms. Verify targeted messages and absence of newly verified output. Use controlled inputs for the denial matrix. Never mint a passing historical package using test-generated keys. — `tests/e2e/recut-denied.spec.ts`

### Offline editing, re-signing and independent replay

- [X] T238 [US4] Start a local-file studio entry with source selection, trust inputs, key tools, timeline and export only. Exclude wallet, service, remote assets, online database dependencies and live checkout controls from the module graph. Also support reviewing and signing musician offers from local files without a network connection. — `apps/studio/src/offline-entry.tsx`
- [X] T239 [US4] Read the original media immutably and verify all evidence using the independent policy and requested brief. Show the original purchase date, edition and exact blocking findings before enabling editing. — `apps/studio/src/recut/open.ts`
- [X] T240 [US4] Create a separate in-memory recut session from the original signed recipe and source buffers. Retain original receipt and grant bytes. Set edition kind to recut and prevent any fallback to the original kind. — `apps/studio/src/recut/session.ts`
- [X] T241 [US4] Translate a selected master interval into source intersections and rebased entrances. Preserve gains and mute. Represent fully excluded parts with a valid muted in-range recipe only when permitted, otherwise block the operation. — `apps/studio/src/recut/cut.ts`
- [X] T242 [US4] Require recut permission from all contributors and separately validate each changed trim, offset, mute and gain. Check use period, recipient and editor at export. Leave ambiguous rights for review. — `apps/studio/src/recut/permissions.ts`
- [X] T243 [US4] Offer a six-second selection of 288,000 frames with adjustable start, previews of original and new duration, changed-track summary and a clear indication that the purchase is reused. Wire local file reopen, eligibility, preview, signing and download to the offline entry as each function is completed. — `apps/studio/src/recut/RecutPanel.tsx`
- [X] T244 [US4] Require the editor key from every grant, recut permission and output kind 1. Sign the new recipe and master against the original purchase. Reject any substituted proof or invalid signature. Check the fixed original rule in the shared verifier even for files made outside the UI. — `apps/studio/src/recut/sign.ts`
- [X] T245 [US4] Write the recut under a new edition identifier with its own private file, permitted backup and optional clean copy. Recheck both editions separately and verify the original input bytes never changed. — `apps/studio/src/recut/save.ts`
- [X] T246 [US4] Add `dist/studio-offline.html` to the self-contained build with local worker, key support and WASM. Check the generated module list for wallet, RPC and analytics code and cold-open without a server. — `scripts/build-offline.ts`
- [X] T247 [US4] Run the disconnected journey with the authorized operator’s separate key, including denial cases and a use date after timely acceptance. Compare both receipts and verify no additional wallet or network call. Record live results separately from CI replay. — `tests/e2e/recut.spec.ts`
- [X] T248 [US4] Generate a publishable six-second edition with an authorized demo editor outside the repository. Record parent edition, new digest, exact duration, shared transaction hash and independent CLI output in the fixture index. — `fixtures/masters/recut.wav`
- [X] T249 [US4] Verify both editions locally under the same inputs and play both in two players. The user waived the two independent reviewer runs for Phase 6. Save sample hashes and normalized findings. Confirm the old edition still verifies when the new file is absent. — `docs/acceptance/us4.md`

**Checkpoint.** The original is unchanged. Both editions verify independently, have different signed master and edition digests, and share the same confirmed purchase. Disallowed edits produce no verified file.

## Phase 7: Polish and cross-cutting concerns

**Goal.** Close product and release gaps. The automated replay, live pilot, offline device checks and three-person trial are distinct sources of evidence. Preserve actual outcomes even when a target is missed.

### Adversarial tests, accessibility and performance

- [X] T250 [P] Generate cases one byte below, at and above every container, field, PCM, chunk-count and nesting cap in the media contract. Include integer wraparound and truncated odd padding. Require bounded failures before allocations. — `crates/package/tests/limits.rs`
- [X] T251 [P] Bound JSON and XDR decoding effort, claims and event counts before deep processing. Exercise unsupported protocols, invalid UTF-8, malformed XDR, duplicate validators and conflicting certificate evidence. Require no panic or false pass. — `crates/verification/tests/proof_limits.rs`
- [X] T252 [P] Run a named mutation matrix across CLI and WASM for every source, edition, permission, signature, policy, scope and receipt contradiction. Assert the expected failing check as well as overall status. — `tests/parity/tampered.test.ts`
- [X] T253 [P] Seed unique private labels, terms and file names in a controlled end-to-end run. Confirm no canary reaches the chain projection, collector, analytics, listening file, URLs or browser error reports. Verify intended private fields remain only in authorized outputs. — `tests/e2e/private-data.spec.ts`
- [X] T254 [P] Check keyboard-only review, signing, timeline edits, confirmation and report download. Test focus return, dialog escape, non-color status labels, error announcements, contrast, reduced motion and 200 percent zoom. — `tests/e2e/accessibility.spec.ts`
- [X] T255 [P] Inject database quota errors, unsupported Web Crypto, worker termination, bad proof, file cancellation and corrupt session data. Require a useful explanation and a recoverable state without a false success or second charge. — `tests/e2e/resilience.spec.ts`
- [X] T256 [P] Measure cold startup separately from warmed 15-second review, visible edit latency, maximum supported media, peak memory and repeated comparisons. Record hardware and run count and include slow runs. — `tests/bench/offline.ts`
- [X] T257 [P] Run the compiled builds in two isolated CI journeys. Exercise draft, signatures and interrupted transport with runtime-only keys, then verify real immutable purchases, existing exports, comparison, PDF and pre-signed recut. Assert mixed inputs fail. Require the separate T280 live journey for full release acceptance. — `tests/e2e/release-journey.spec.ts`
- [X] T258 Centralize enforcement of tested allocation and parser limits. Reject inputs that exceed budgets without constructing nested buffers. Rerun all minimized cases and keep them as regression tests. — `crates/package/src/limits.rs`
- [X] T259 Exercise bounded cancellation and memory release under maximum files and repeated comparisons. Avoid retaining full media after reset. Re-run cross-runtime tests after any memory optimizations. — `apps/verifier/src/worker.ts`
- [X] T260 Resolve keyboard focus, contrast, animation, layout and long identifier wrapping issues found in review. Verify light and dark system settings preserve the chosen theme's readable states in both offline files. Retest all reported accessibility and resilience failures. Fix functional issues in the owning components and retain their regression tests. — `packages/ui/src/theme.css`
- [X] T261 Record measured review time, edit response, memory and archive wait separately. Compare against 3 seconds, 100 ms and 256 MiB targets. Address observed bottlenecks and disclose unmet engineering targets. — `docs/acceptance/performance.md`
- [X] T262 Summarize every mutation by fixture hash, check, expected status and observed CLI and WASM result. Block release for any false pass, crash, partial transfer, duplicate payment or unintended disclosure. — `docs/acceptance/adversarial.md`

### Clean build, demonstration data and operations

- [X] T263 [P] Verify provenance, attribution, total size, license, participant disclosure and hashes for each distributed recording, agreement, trust file and proof. Recreate deliberate mutations and fail on a changed original. — `scripts/check-fixtures.ps1`
- [X] T264 [P] Inventory generated assets and scan for wallet secrets, wrapped keys, recovery journals, private environment values, external fetches and unintended source maps. Verify offline checksums and ensure no test-only trust bypass ships. — `scripts/check-dist.ps1`
- [X] T265 [P] Document server profile enrollment, RPC limits, TLS, origin allowlist, disk sizing, health checks, bounded job retries, retention, restart and rebuilding a proof after losing the service volume. — `docs/operations/collector.md`
- [X] T266 [P] Document independent acquisition and verification of release hashes, roster, policies and validator snapshots. Include key rotation, historic policies, testnet reset, lost editor key and unavailable evidence procedures. Include tested CLI or form examples for creating new briefs and independently enrolling a policy outside the demo. — `docs/operations/trust.md`
- [X] T267 [P] List where each field is stored and who can read it. Explain plaintext private WAVs, backup sensitivity, reusable recording hashes, revocation limits, deleting local drafts and preserving recovery data before browser cleanup. — `docs/operations/privacy.md`
- [X] T268 [P] Collect the pinned source revisions, Apache-2.0 notices, fonts, browser packages, binary redistribution terms and audio permissions. Include required license texts with the downloadable distribution. — `THIRD_PARTY_NOTICES.md`
- [X] T269 Make `pnpm build` produce the contract, checked bindings, native CLI, WASM, static studio, two offline HTML files and service image inputs in a clean output directory. Fail on stale or drifting bindings. — `scripts/build.ps1`
- [X] T270 Implement `pnpm demo` as a reproducible local build and launch with saved, explicitly dated purchases, separately selectable briefs and offline downloads. Require no wallet or network for review after setup. Use the Vite preview server only for the online studio. Open verifier and offline editor from disk. — `scripts/demo.ps1`
- [X] T271 Create a clear first-run path for listening to stems, opening the two completed orders and trying a new testnet purchase. Separate historical results from live states, disclose controlled recipients and disable any automatic approval. — `apps/studio/src/demo/DemoStart.tsx`
- [X] T272 Load the published project manifest and matching source files. Default to read-only fixture review, verify checksums, distinguish network epochs and prevent a saved demo from overwriting a personal draft. — `apps/studio/src/demo/Fixtures.ts`
- [ ] T273 Prepare a fresh testnet payer-bound order and disposable session participants. Require an independent reviewer to confirm role, key fingerprint and payee through a separate channel before creating a dated session policy. Test rejection of auto-enrollment. Label controlled roles and require each approval. Preserve historical policies and never distribute private keys. — `apps/studio/src/demo/LiveOrder.tsx`
- [X] T274 Build versioned archives for the studio, offline review kit, native CLI and authorized examples. Keep reviewer trust material separately distributed. Generate SHA-256 manifests, build metadata and license inventory. Regenerate checksums and deployment manifests from the final bytes after any subsequent change. — `scripts/release.ps1`
- [X] T275 Run locked builds, formatting, clippy, typecheck, Cargo, Vitest, Windows CLI, container smoke tests and cold Playwright on main. Run both deterministic suites without credentials. Require a pre-signed recut fixture. Fail on empty or skipped required suites, live calls or verification bypasses. Track live acceptance separately. — `.github/workflows/verify.yml`
- [X] T276 Repeat the deterministic quickstart on an independent clean checkout or clean source export after setup. Verify no key, account or live network is needed to replay historical evidence. Record versions and exit codes. Reserve live steps for the authorized operator in T280. — `docs/acceptance/clean-build.md`

### Hosted studio, live pilot and spending decision

- [ ] T277 Set appropriate deployed policy headers for locally served assets, WASM, workers and approved wallet and service endpoints. Keep offline file restrictions separate. Verify required wallet interactions still work. — `apps/studio/public/_headers`
- [X] T278 Record the static studio build settings, approved service profile, persistent volume setup, public configuration, HTTPS origins, health probes, rollback artifact and safe redeployment order. Keep provider credentials out of the repository. — `docs/operations/deployment.md`
- [ ] T279 Deploy the approved testnet collector with TLS on persistent storage and the static studio on Cloudflare Pages when authorized. Check the hosted build, real wallet connection, proof collection across restart and downloaded offline kit. — `docs/acceptance/staging.md`
- [ ] T280 Run the complete authorized hosted testnet journey with newly enrolled signers and an operator-held editor key. Collect three fresh consents, perform one purchase, close after sending, recover the proof and export both copies. Disconnect, sign a recut and verify both editions. Record fee, archive time, public references and outcomes separately from CI. — `docs/acceptance/live-pilot.md`
- [ ] T281 Before considering mainnet, record a timestamped acquisition quote, fees, reserve, deployment and transaction simulation estimates, failed-attempt allowance and contingency. Calculate all-in USD cost without subtracting controlled payouts. — `docs/release/budget.md`
- [X] T282 Record the network decision. Use testnet when authorization, trust, funding, profile verification or cost certainty is missing, or when projected total reaches US$20. Label the chosen network everywhere and keep judge retries on testnet. — `docs/release/network.md`
- [X] T283 For an authorized in-budget mainnet run, independently verify the deployed code and native SAC and create a separate dated policy. Otherwise record the verified testnet deployment and explicitly state that no mainnet transaction was made. — `docs/release/deployments.md`
- [ ] T284 On the selected network complete or reuse two genuine, verified A and B purchases and reserve an independent live demonstration order. List network, contract, ledger, public transaction references, actual fees and team-controlled accounts. Recheck budget before every expense. — `docs/release/transactions.md`
- [ ] T285 Freeze the final cleared drum, bass and keys sources, exact 15-second pair, six-second recut, stripped WAV, matching backup, proofs and mutation catalog. Rebuild and reverify all dependent artifacts if any source, policy epoch, contract or purchase changes. Re-run every downstream test, rebuild release archives and refresh the authorized deployment against the final selection before recording evidence. — `fixtures/index.json`
- [ ] T286 Download the hosted release on another machine, authenticate files through the separate checksum channel and disconnect. Run the complete acceptance flow without cache, server, developer tools or prior local account. — `docs/acceptance/distribution.md`

### Independent trials and release evidence

- [X] T287 [P] Prepare a normal folder of equivalent signed agreements, client brief, master audio and receipts. Match the evidence burden, use equivalent campaigns and avoid filename clues in either format. — `docs/research/folder-baseline.md`
- [X] T288 [P] Prepare anonymous participant codes, consent notes, format order, start and stop conditions, correctness rubric, confidence, errors, onboarding friction and willingness to use on a paid job. Keep personal details outside public results. — `docs/research/session-form.md`
- [X] T289 [P] Allocate the 90 seconds to three audible parts, an approved checkout, pending archive state, a clearly dated completed purchase, disconnected A/B review and report export. Include a contingency for slow confirmation without mislabeling earlier results. — `docs/demo/storyboard.md`
- [ ] T290 Run three paired producer or editor sessions without coaching. Alternate format order and vary equivalent briefs. Record elapsed times, correct campaign, conflict explanation, requested evidence, incomplete attempts and feedback for each participant. — `docs/research/sessions.md`
- [ ] T291 Calculate the paired-completer medians and percentage reduction using the quickstart formula. Report denominators, errors, all three unaided choices, reversed-brief behavior and willingness counts. State whether 25 percent and two-of-three targets were reached. — `docs/research/results.md`
- [ ] T292 Triage observed confusion by task, correct misunderstandings caused by the interface, add regression coverage and rerun affected journeys. Keep original observations separate from any later retest. Repeat release build and distribution checks for any changed release artifact before recording the video. — `docs/acceptance/usability.md`
- [ ] T293 Time a complete 90-second rehearsal on the intended devices. Confirm readable network labels, visible disconnect, two independently valid payments, campaign-only mismatch and a legible failed or passed report. Remove secrets and private notifications from the capture area. — `docs/demo/rehearsal.md`
- [ ] T294 Record and inspect the final video and captions. Check duration and audio balance, listen for distortion and verify every demonstrated payment and reported result against the release artifacts. Store an authorized share reference and checksum. — `docs/demo/video.md`
- [X] T295 Write the product pitch, single-command demo, build requirements, testnet setup, contract and proof references, file handling, offline review, spending disclosure, known limitations, troubleshooting and links to the trial results and license notices. — `README.md`
- [ ] T296 Replace planning-only caveats with tested commands and real supported versions. Verify CLI flags, exit codes, file paths and the complete reproduction sequence against the frozen release. — `specs/verify-music-licenses/quickstart.md`
- [X] T297 Link each FR and SC to its test output or human evidence with date, build hash, outcome and remaining limitations. Mark measured targets honestly. Block product acceptance for unresolved required behavior or any unsafe result. — `docs/release/criteria.md`
- [ ] T298 Review constitution compliance, actual acceptance evidence, final tree and all release fixes. Rerun affected suites, clean build and authorized live acceptance on the frozen revision. Record local checksums, source revision and artifact inventory before publication. Leave unmet targets visible. — `docs/release/checklist.md`
- [ ] T299 Check current rules and deadline. Prepare the approved frozen source, studio, kit, contracts, transaction references, trial results, credits and video. Obtain explicit authorization for external publication, publish the approved materials and record exact public URLs, revision and checksums. If authorization is absent, leave publication pending. — `docs/release/submission.md`
- [ ] T300 After publication verify repository, studio, kit and video URLs from an unauthenticated browser. Match public revision and checksums to T298. Submit only with explicit submission authorization and record the actual confirmation. Keep submission pending if links fail or confirmation is absent. — `docs/release/submission.md`

**Checkpoint.** Separate product acceptance at T298 from external submission at T300. A working build does not establish adoption, mainnet activity or submission. Record each claim only with corresponding evidence.

## Dependencies and execution order

```text
Setup T001–T015
  → upstream proof T016–T022
  → signed checkout T023–T046
  → certified transfers T047–T056
  → independent WAV proof T057–T072  [stop on failure]
  → US1 offline verifier T073–T117   [first usable MVP]
  → US2 new purchases T118–T193
  → US3 delivery T194–T232           [all P1 stories]
  → US4 recuts T233–T249
  → release testing T250–T276
  → hosted pilot and network decision T277–T286
  → trials and demo T287–T296
  → product decision T297–T298
  → authorized submission T299–T300
```

The arrows give the default solo implementation order. Each story can be accepted against fixed inputs without rerunning the preceding live journey.

| Story | Reusable dependency | How to test it in isolation |
|---|---|---|
| US1 | Phase 2 packages, independent policy and briefs | Start from an empty browser profile with no studio installed. |
| US2 | Shared order bytes and settlement verifier | Start from three sources and an empty journal. No timeline or report is required. |
| US3 | Verified purchase, grant records, source blobs and editor key | Import a completed order and disable the collection service. |
| US4 | US3 delivery and editor code plus US1 review logic | Take the private WAV to a fresh machine without the original draft database. |

### Parallel examples

There are **96 parallelizable tasks**. Treat each contiguous marked group as its own batch. File ownership stays separate until the following unmarked integration task.

| After | Independent work | Join point |
|---|---|---|
| T015 | T016–T019 prepare fixture provenance, trust review, audio clearance and upstream tests | T020 certificate verification |
| T072 · US1 | T073–T082 define review, scope, identity, backup, CLI, parity, browser and export tests | T083 starts domain implementation |
| T117 · US2 | T118–T130 define contract, wallet, storage, service, privacy and recovery tests | T131 closes contract coverage |
| T147 · US2 | T148–T151 prepare network checks, wallet adapter, journal and error vocabulary | T152 constructs the payer transaction |
| T193 · US3 | T194–T201 define audio, timeline, privacy, permissions and delivery checks | T202 starts production imports |
| T232 · US4 | T233–T237 define permission, file import, cut translation and offline journey tests | T238 builds the isolated editor |
| T249 | T250–T257 run independent limit, parity, privacy, accessibility, resilience, performance and integration work | T258 starts release fixes |

## Requirement coverage

For each row, the implementation range points to the owning work. The evidence references are the checks to inspect before closing the requirement. Keep the actual results in `docs/release/criteria.md`.

| ID | Required behavior | Owning tasks | Evidence |
|---|---|---|---|
| FR-001 | No-login, disconnected review | T093–T115 | T078, T080, T115, T117, T286 |
| FR-002 | Separate checks and conservative overall verdict | T085–T092, T104–T107 | T073, T079, T096, T252 |
| FR-003 | Independent brief and explicit use rights | T028–T029, T083–T089, T102, T242 | T075–T076, T117, T233, T237 |
| FR-004 | Exact source, arrangement and master reproduction | T031, T061–T067 | T057, T072, T194, T219 |
| FR-005 | Authenticated complete order and exact transfers | T047–T055, T186 | T048, T056, T096, T193 |
| FR-006 | Offline PDF and original agreements | T106, T109–T114 | T081, T116–T117 |
| FR-007 | Musician-controlled signed terms | T023–T030, T132–T147 | T024, T121–T122, T129, T190 |
| FR-008 | Full review, distinct offers and payer approval | T032–T036, T141, T148–T157, T273 | T074, T118, T123, T129, T193 |
| FR-009 | Atomic XLM payouts and fresh recipient | T037–T046, T153, T160 | T025, T046, T119, T131, T192–T193 |
| FR-010 | At-most-once settlement across retries | T037, T150, T156–T167 | T120, T124–T125, T190, T193 |
| FR-011 | Resumable evidence collection | T158, T163–T165, T168–T189 | T124–T128, T190–T191, T280 |
| FR-012 | Public data minimization and cleared material | T003, T018, T028, T132–T135, T170 | T130, T253, T263–T264 |
| FR-013 | Audible parts and frame-accurate editing | T202–T219 | T194–T195, T198, T200, T219 |
| FR-014 | Signed editions and retained purchase | T028, T064, T088, T141, T222–T223, T238–T245 | T076, T233, T235–T236, T247–T249, T280 |
| FR-015 | Permissions for private, clean and backup delivery | T220–T231 | T196–T197, T199, T201, T232 |
| FR-016 | Bounded parsing and backup revalidation | T063–T066, T090, T258 | T058, T077, T082, T250–T252 |
| SC-001 | Disconnected real payment and negative controls by hour 48 | T016–T072 | T022, T046, T056, T072 |
| SC-002 | Three unaided correct decisions and reversal | T107, T287–T291 | T117, T290–T291 |
| SC-003 | Three exact payouts or none, safe retry | T038–T046, T156–T167 | T046, T119, T190, T192–T193 |
| SC-004 | Two players and two disconnected reviewers agree | T231–T249 | T232, T249, T286 |
| SC-005 | Zero false passes in the adverse corpus | T070, T250–T262 | T096, T237, T262 |
| SC-006 | Three paired trials, ≥25% median reduction and ≥2 willing users | T006, T287–T292 | T290–T292 |
| SC-007 | 90-second demonstration and personal mainnet cost below US$20 | T270–T274, T279–T285, T289, T293–T294 | T281, T284, T294, T297 |

### Supporting work outside individual acceptance scenarios

T001–T015 establish the branch, schedule, development tooling, fixture boundaries and reproducible builds for all stories. T263–T268 provide distribution, attribution, privacy, operations and trust checks. T269–T279 build, package and stage the product. T295–T300 document acceptance, publication and submission. Treat these as project obligations even when an individual FR row does not name them.

## Implementation strategy and completion rules

1. **Build days 1–2.** Keep T001–T072 on the critical path. Use the real signed fixture path before the production UI exists. Archive delays are time to prepare the renderer and negative controls, never a reason to mark a receipt ready.
2. **Days 3–6.** Complete the independent review MVP and new-purchase flow. The MVP is US1 on genuine saved purchases. Keep the payment journal, signature path and recovery checks in scope for the working studio.
3. **Days 7–10.** Complete delivery and recuts. Demonstrate a new purchase through authorized delivery, then put the studio offline and reproduce a revision without any upload.
4. **Days 11–12.** Run the adverse corpus, hosted pilot, budget decision and independent trials. Reviewers must not see expected answers. Use the same locked release for comparison and report changes made after trials.
5. **Days 13–15.** Repeat the clean build, release checks, demonstration and link checks. Protect the proof, safety, privacy and recovery gates if time runs short. Extra wallets, animation, hybrid signatures, public catalogs and royalties stay outside v1.
6. **Close with evidence.** Record every implemented behavior, blocked check, manual observation, unmet target and public claim separately. A skipped mainnet purchase is a documented testnet choice. A missed user target stays a measured miss. An unsigned order, fabricated payment, false verification or missing required feature blocks product acceptance.
