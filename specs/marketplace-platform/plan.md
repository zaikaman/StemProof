# Implementation Plan: StemProof Music Marketplace and Production Platform

**Branch:** `main` (all work stays on `main`) | **Date:** 2026-12-18 | **Spec:** [spec.md](file:///d:/RealStemProof/specs/marketplace-platform/spec.md)
**Input:** Feature specification from `/specs/marketplace-platform/spec.md`, [research.md](file:///d:/RealStemProof/specs/marketplace-platform/research.md), [data-model.md](file:///d:/RealStemProof/specs/marketplace-platform/data-model.md), [checkout-v2-1.md](file:///d:/RealStemProof/specs/marketplace-platform/contracts/checkout-v2-1.md), and [marketplace-api.md](file:///d:/RealStemProof/specs/marketplace-platform/contracts/marketplace-api.md).

## Summary

Expand StemProof's Standing Grants v2 foundation into a full self-serve music licensing marketplace and production platform (**Splice + lightweight DAW + atomic Stellar splits + offline cryptographic WAV proof**):
1. Fix self-owned stem licensing in Soroban (`contracts/checkout` v2.1) and non-destructive slot replacement in Studio, and provide an optional one-click auto-funded Testnet Session Wallet (`sessionWallet.ts`) alongside external Stellar wallets.
2. Turn the catalog dropdowns into a full Music Marketplace (`#marketplace`) with filtering, inline preview playback, musician profiles, local favorites/collections, and 1-click Send to Studio.
3. Build a deterministic local Musical + Legal Compatibility Engine (`audioAnalysis.ts` + `compatibility.ts`) that estimates BPM, key, and energy on upload, scores companion stems, and offers 1-click replacements whenever a mix edit violates a stem's signed permissions.
4. Add a Musician Dashboard (`#dashboard`) showing total XLM earnings, sales history with Stellar Expert links, best-selling stems, and immutable unlisting/republishing workflows.
5. Protect lossless studio originals behind Soroban settlement verification while serving band-limited/watermarked public previews (`previewAudio.ts`) for browsing and pre-purchase mixing.
6. Upgrade Studio into a persistent Producer Workspace (`projects`, `mixVersions`, `favorites`, `collections` in Dexie IndexedDB) with auto-save recovery, version history, project duplication, purchased library, expiration reminders, and additional license purchases.
7. Add zero-account Private Client Review Links (`/#review/<token>`) supporting multi-version listening, timestamped feedback, approvals, authorized license verification, and deliverable downloads.
8. Raise canonical lossless PCM audio support from 30s to 120s (`5,760,000` frames at 48 kHz) and decode WAV/FLAC/AIFF/MP3/OGG with peak dBFS / LUFS metering and clipping warnings.

## Technical Context

**Language/Version:** Rust 1.93.0 (Edition 2024, `wasm32v1-none` Soroban target + `wasm32-unknown-unknown` WASM target), TypeScript 7.0.2, Node.js 24.x, pnpm 10.22.0
**Primary Dependencies:** Soroban SDK (`contracts/checkout`), `ed25519-dalek` / `sha2` / `externalize-core` (`crates/*`), `wasm-bindgen` 0.2.130, `@stellar/stellar-sdk` + `@creit.tech/stellar-wallets-kit` (`packages/stellar`), Hono + Zod + `postgres` + `@aws-sdk/client-s3` (`apps/workspace-service`), React 19 + Vite 8 + Zustand + Dexie 4 (`apps/studio`, `apps/verifier`, `packages/ui`)
**Storage:** Additive PostgreSQL 17 tables (`catalog_stems`, `license_orders`, `musician_profiles`, `action_nonces`, `review_links`, `review_versions`, `review_comments`, `receipt_jobs`), Cloudflare R2 (`catalog/<id>.wav`, `previews/<id>.wav`, `reviews/<id>/*`), browser IndexedDB (Dexie v2 `StudioDB` + `stemproof.sessionWallet`)
**Testing:** `cargo test --workspace --locked --offline` (`pnpm test:cargo`), Vitest 5.1.2 (`pnpm test:signing`, `pnpm test:replay`, `pnpm test:service`), Playwright 1.66.0 (`pnpm test:browser`, `pnpm demo -Check -Port 5307`), live Testnet rehearsal (`apps/workspace-service/test/marketplace.live.mjs`)
**Target Platform:** Web browser (Desktop 1280px+ & Mobile 390px+), standalone offline HTML (`verifier.html`, `studio-offline.html`), Windows x64 CLI (`stemproof.exe`), Heroku Node 24 API, Vercel static frontend
**Performance Goals:** Inline Marketplace preview playback < 1s; local BPM/key DSP analysis < 1.5s for 120s stem; live Soroban checkout settlement ~5s; offline WAV verification < 2s for 120s mix
**Constraints:** `CARGO_NET_OFFLINE=true`, strict `scripts/test.ps1` isolation rules, strictly additive production DB migrations (zero drops/deletes on `.env` database), `<= 120s` (`5,760,000` frames) canonical audio cap, zero emojis anywhere
**Scale/Scope:** 8 prioritized user stories (5 P1, 3 P2), 110 granular tasks across contract, Rust crates, backend, frontend, fixtures, and verification

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **Correctness and explicit contracts:** **Pass.** Both `checkout-v2-1.md` and `marketplace-api.md` specify byte-exact Soroban validation rules, `StemProof/v2/` hashing, explicit error codes, single-use SEP-53 challenges, and capability-token boundaries.
- **Tests as evidence:** **Pass.** Every phase specifies contract, Rust, Vitest service/signing/replay, Playwright E2E, and live Testnet rehearsal tests before behavior changes, with zero skipped or mocked assertions.
- **Reproducibility and independent verification:** **Pass.** Offline verification (`crates/verification` + `verifier.html` + `stemproof.exe`) remains 100% deterministic and self-contained up to 120s mixes using independent `brief.json`, `policy.json`, and `validators.toml`, independent of Marketplace/Review servers.
- **Maintainability through simplicity:** **Pass.** Note Constitution Product Constraint #1 explicitly permits public catalog expansion *"unless a feature specification changes that boundary"*—this feature specification explicitly expands that boundary. All auth mutations reuse single-use SEP-53 wallet challenges rather than adding a second auth stack; project/version drafts stay in local IndexedDB.
- **Safe handling of value and evidence:** **Pass.** Self-owned checkouts require `>= 1` paid external musician (`total > 0`), lossless originals fail closed (`403`) without verified settlement or publisher auth, unlisting preserves historical buyer proofs, and review links fail closed when revoked or expired.

*Post-Design Re-Check:* **Pass.** No unresolved constitution violations or exceptions remain.

## Project Structure

### Documentation (this feature)

```text
specs/marketplace-platform/
├── spec.md                              # Feature specification (US1-US8, FR-001..FR-024, SC-001..SC-009)
├── checklists/
│   └── requirements.md                  # Spec validation checklist
├── research.md                          # Resolved technical decisions (Sections 1-9)
├── data-model.md                        # Additive Postgres DDL + Dexie v2 schema + state machines
├── contracts/
│   ├── checkout-v2-1.md                 # Soroban v2.1 self-owned slot + 120s audio contract delta
│   └── marketplace-api.md               # Catalog, protected originals, dashboard, and client review API
├── quickstart.md                        # Local, offline, disposable-DB, and live Testnet rehearsal steps
├── plan.md                              # This implementation plan
└── tasks.md                             # Dependency-ordered checklist (T001-T110)
```

### Source Code (repository root)

```text
contracts/checkout/src/
├── lib.rs, hash.rs, settle.rs, types.rs, validate.rs
└── test.rs, test_atomicity.rs, test_storage.rs, test_validation.rs

crates/
├── audio/src/                           # pcm.rs (MAX = 5_760_000 for 120s), recipe.rs, mix.rs
├── package/src/                         # grant.rs, digest.rs, signatures.rs, limits.rs, manifest.rs
├── verification/src/                    # envelope.rs, settlement.rs, transfers.rs, identity.rs, agreements.rs, scope.rs
├── wasm/src/                            # lib.rs, studio.rs, delivery.rs
└── cli/src/                             # main.rs, fixtures.rs, policy.rs, verify.rs

packages/
├── stellar/src/                         # identity.ts, build.ts, inspect.ts, simulate.ts, reconstruct.ts, wallet.ts, sessionWallet.ts
└── ui/src/                              # AppShell.tsx, Journey.tsx (Studio, Marketplace, Publish, Dashboard, Verify, Demo)

apps/
├── workspace-service/src/
│   ├── index.ts, config.ts, hostedReceipts.ts
│   ├── catalog-schema.sql, marketplace-schema.sql
│   ├── catalog.ts, previewAudio.ts, authNonce.ts, reviews.ts
│   └── test/marketplace.live.mjs
├── studio/src/
│   ├── App.tsx, HostEntry.tsx, StudioWorkspace.tsx, PublishStem.tsx
│   ├── catalog/                         # api.ts, audioConvert.ts, audioAnalysis.ts, compatibility.ts, Delivery.tsx, payment.ts, rules.ts
│   ├── marketplace/                     # Marketplace.tsx, MusicianProfile.tsx, favorites.ts
│   ├── dashboard/                       # MusicianDashboard.tsx
│   ├── workspace/                       # ProjectManager.tsx, PurchasedLibrary.tsx
│   ├── orders/                          # db.ts (Dexie v2), project.ts, money.ts, ...
│   ├── timeline/                        # Studio.tsx, Track.tsx, Transport.tsx, Waveform.tsx
│   ├── export/                          # DeliveryPanel.tsx, prepare.ts, ...
│   ├── recut/                           # RecutPanel.tsx, ...
│   └── wallet/                          # WalletContext.tsx
└── verifier/src/
    ├── main.tsx, Workspace.tsx, App.tsx, ClientReview.tsx
    ├── Listening.tsx, Review.tsx, Agreements.tsx, Payments.tsx, Findings.tsx
    └── landing/                         # Landing.tsx, chapters.ts

fixtures/                                # catalog.json + v2.1 Testnet fixtures + scripts/check-fixtures.ps1
tests/                                   # signing/, parity/, replay/, service/, e2e/
```

**Structure Decision:** Extend the existing Rust workspace (`contracts/checkout`, `crates/*`), monorepo packages (`packages/stellar`, `packages/ui`), Hono backend (`apps/workspace-service`), and Vite/React frontends (`apps/studio`, `apps/verifier`) cleanly in place with modular sub-directories (`marketplace/`, `dashboard/`, `workspace/`) rather than introducing extra apps or services.

## Complexity Tracking

| Addition | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| Single-wallet `sessionWallet.ts` | Lets judges without browser wallet extensions execute real Testnet Publish + Checkout flows in 1 click | External-wallet-only UX blocks cold judge testing on clean browsers |
| Public preview synthesizer (`previewAudio.ts`) | Protects lossless commercial originals from free scraping while preserving exact frame timing for mixing | Serving truncated clips breaks alignment; serving full WAVs publicly breaks commercial trust |
| Local DSP `audioAnalysis.ts` + `compatibility.ts` | Delivers musical + legal compatibility ranking and 1-click conflict replacement offline | Manual BPM/key tags alone fail on untagged WAV uploads and ignore permission flags |
| Capability-token `reviews.ts` + `ClientReview.tsx` | Enables 0-account client listening, version comparison, timestamped comments, and authorized delivery | Requiring client wallets or accounts reintroduces multi-party onboarding friction |
