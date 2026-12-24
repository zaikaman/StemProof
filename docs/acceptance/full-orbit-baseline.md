# Full Orbit baseline · 15 December 2026

> Historical baseline record. Its phase tasks and commands describe the earlier Full Orbit implementation and are not current run instructions. Use the [Marketplace quickstart](../../specs/marketplace-platform/quickstart.md) for current commands.

Started on main at 1e591042e4e715fffdfa9bdc242473e77cfb3aa5. Only AGENTS.md had an unstaged change. Preserved it. No separate Spec Kit checklist. The private pnpm workspace uses Git ignores for outputs and secrets and a deny-by-default Dockerfile allowlist. No package publication, Terraform, Helm, ESLint or Prettier config.

## Starting evidence and gaps

Paths below refer to the repository root. The two purchases in docs/release/transactions.md predate this increment. All new work here uses replay.

| FR | Existing evidence | Missing work and acceptance test |
|---|---|---|
| 01 | tests/e2e/self-service.spec.ts switches briefs | Compare decoded PCM, read both PDFs, verify downloads and repeat disconnected on another machine |
| 02 | fixtures/trust/deployment.json pins historical checkout | Authenticate current issuer and payout challenges, reject replay and revoked epochs |
| 03 | Studio Reviewer and CLI policy check | Prove independent import survives managed outage and rejects substitution |
| 04 | workspace-service auth and local encrypted keys | Test session renewal, account swaps and replacement without signing rights |
| 05 | Studio contributor and testnet wallet flows | Rehearse wrong network, declined prompt and recording mismatch on phone |
| 06 | workspace-service/test.mjs covers titles and transfers | Add private revisions, inbox, retry and revoked device tests |
| 07 | tests/e2e/people.spec.ts portable approvals | Exercise negotiated revision across sessions and stale response refusal |
| 08 | contracts/checkout and docs/acceptance/us2.md | Reconcile interrupted fresh payment and verify fees, balances and archive latency |
| 09 | tests/e2e/delivery.spec.ts and recut.spec.ts | Test recipient-specific retrieval, embedded source denial and revoked links |
| 10 | accessibility.spec.ts and onboarding.spec.ts | Repeat keyboard/reflow and check the offline handoff |
| 11 | docs/acceptance/clean-build.md records v1 | Freeze candidate, rerun clean gates, time walkthrough and verify public links |

Phase 1 protects working product and code quality by separating measured runs from pending acceptance. The [offline review](us1.md) shows the campaign conflict on the historical pair. See [owners and dependencies](../operations/full-orbit-dependencies.md).

## Clean rehearsal before changes

Used git archive of the revision above, extracted to an empty directory. No copied targets, node_modules, dist or generated bindings. Used populated local caches and pnpm install --offline --frozen-lockfile. Windows x64, PowerShell 7.7.0, Node 24.11.1, pnpm 10.22.0, Rust 1.93.0, wasm-bindgen 0.2.130, Chromium 160.0.8195.19 and Docker Engine 29.9.2. Build scripts selected the project tool directory's Stellar 30.0.1 over PATH's 25.1.0.

- pnpm typecheck and pnpm build passed. 69 staged assets. The fixture check verified 27 indexed files, redistribution of the [synthesized cue](../../fixtures/audio/README.md), controlled grants and signed recut. No new network purchase.
- The five phase-2 quickstart Playwright files passed 18/18. `scripts/rehearse-phase2.ps1` against `dist/stemproof.exe` and `fixtures/trust` produced all 12 expected results. The disposable PostgreSQL 17 test passed. No hosted provider was exercised.
- pnpm bench failed at tests/bench/offline.ts with “Edit not visible”. The first numeric input now displays seconds and the range uses frames. No complete benchmark report from that run. A separate diagnostic run measures the same assets with corrected units.
- pnpm demo opened the baseline build on IPv4 loopback port 5173 in the workspace. Browser contexts enforce network denial during offline tests. The physical host stayed online.
- pnpm test passed 77 Cargo, 207 Vitest and 54 browser cases. pnpm demo -Check -Port 5307 passed. With a scratch benchmark reading seconds, cold launch took 432 ms, first review 233 ms, five warm reviews 208–343 ms, four comparisons 543–1221 ms and five edits 15–30 ms. Peak renderer sum at the size limit was 326.6 MiB. Concurrent compilation affected timings.
- T018 remains dependent on a separately sourced computer, two independent reviewers and an authenticated distribution channel. The release operator owns arranging these with permission. Same-host tests cannot rule out distribution substitution or second-device incompatibility.

## Foundation checkpoint

T005–T010 improve working product and code quality. Strict startup may disable a misconfigured installation, so the local path remains available. pnpm typecheck, pnpm build, pnpm bench and pwsh -NoProfile -File apps/workspace-service/test.ps1 passed. Benchmark now verifies the labeled seconds field against each requested tenth-second step and the actual frame slider. The service test rejects missing settings and wrong identity, denies cross-origin writes and restores an absent index while retaining membership across a fresh database connection and service instance. No external identity, mail or storage provider was contacted.

The historical command `pnpm exec playwright test full-orbit-offline.spec.ts receipt-service.spec.ts verifier.spec.ts` passed seven tests, including five fresh contexts, standalone replay, local-only guidance and durable collector restart. This checked isolation on one host. Current [trust boundaries](../operations/full-orbit-trust.md) describe the active model.

## Managed trust checkpoint

T019–T028 passed the [local Phase 4 checks](full-orbit-trust.md). The independent reviewer owns protected signing and root distribution. The deployment operator owns staging OIDC, HTTPS and credential isolation. Without those integrations, managed issuance stays disabled by default and external custody remains unverified. Historical review and independent import remain available.

## Musician checkpoint

T029–T039 cover the [local phone rehearsal](full-orbit-musician.md) and [key recovery decision](../operations/signing.md). The deployment operator still owns live verified-email and authority checks. The musician owns physical device testing, Varial approval, account activation and funding checks on the approved testnet. Provider return, extension compatibility and phone file handling remain external risks. Keep the portable exchange available.

## Connected approvals checkpoint

T040–T053 have a [local browser and service rehearsal](full-orbit-connected.md). The deployment operator owns isolated HTTPS, OIDC, SMTP, private object storage and authority provisioning. The project owner must authorize specific recipients before external delivery. Until then, provider callbacks, mailbox delivery, bucket lifecycle and physical device recovery remain unverified. Keep staging disabled and the offline exchange available.

## Settlement checkpoint

[Phase 7 replay and rollback](us2.md#full-orbit-phase-7-replay-on-15-december-2026) cover T054–T062. [T193 passed](live-pilot.md) on the same post-cutoff contract on 15 December 2026 (ledger 6255763, ~299 seconds from close to collector bundle capture). A separate second live repetition for T063 remains pending operator approval. Independent participant enrollment, external wallet prompts and hosted delivery remain separate checks. Keep historical A/B available during any outage.

## Delivery checkpoint

T064–T072 have [recipient and service evidence](us3.md#full-orbit-phase-8-delivery-on-15-december-2026) and [recut playback results](us4.md#full-orbit-phase-8-reproduction-on-15-december-2026). The release operator owns the remaining T073 check on two physically disconnected computers with independently authenticated files. One Windows machine and two players were available. Cross-device portability remains unverified. Provider deployment remains a separate gate.
