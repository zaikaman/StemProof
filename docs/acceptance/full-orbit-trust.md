# Phase 4 acceptance · 15 December 2026

> Historical rehearsal record. The enrollment and managed-root tests described here were removed when wallet-bound recognition replaced hosted enrollment. Use the current [trust boundaries](../operations/full-orbit-trust.md) and [Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for current behavior.

Local verification on main for FR-02 and FR-03. The connected and historical runs are separate. No live deployment, invitation, purchase or provider sign-in took place.

## Reproduction

With the [pinned prerequisites](../../specs/verify-music-licenses/quickstart.md), Docker and Playwright Chromium, run from the repository root.

~~~powershell
pnpm typecheck
pnpm build
pwsh -NoProfile -File apps/workspace-service/test.ps1
pnpm exec playwright test full-orbit-trust.spec.ts
pnpm demo -Check -Port 5307
~~~

| Check | Observed outcome |
|---|---|
| T019, T021, T022 · historical enrollment tests | Disposable PostgreSQL 17 accepted repeat migration. Separate Ed25519 signatures from a musician key and a Stellar payout key produced a pending binding. Wrong account, cross-workspace access, changed subject proof, expired identity, expired or consumed nonce, key reuse and conflicting enrollment were blocked. Identical operation replay returned the original binding. |
| T023, T024 · authority | A separate ephemeral reviewer key signed the dated testnet policy. Participant approval, wrong issuer, unknown epoch and overlapping ledger range failed. An invalid signature left revision 1 unchanged and retry succeeded. Refresh retained the original policy. Withdrawal blocked current setup and preserved all three snapshots. A new key required a fresh proof. Renewal also required fresh signatures. With authority configuration removed, current setup was unavailable and the archived package remained readable. |
| T020, T026 · historical connected browser test | A temporary production build had only the independently supplied public root. Chromium at 375 px opened New project with no manual files. At 1280 px the verifier downloaded the matching signed package. Clearing the session blocked setup. Independent import was an explicit choice. Browser requests went to the in-process Hono service and disposable database. The session was seeded directly. |
| T025, T027 · historical disconnected browser test | The standalone verifier used genuine historical testnet master A, brief A and the unchanged v1 trust files. A temporary Ed25519 key wrapped the historical policy for the test. No root, a rotated issuer, changed validator bytes and a signed withdrawal before purchase prevented a pass. The matching signed package and the independent pair each passed without network requests. |

The temporary wrapping signature tests the format. It has no historical authority over the original musicians, transaction or date. The [Stellar evidence](../release/transactions.md) remains the original controlled replay. The project test exercised one proven musician. Three live consents, mobile wallet signing and email delivery are separate gates.

## T028 results and limits

Type checking and build passed with 27 verified fixture files and 71 staged assets. All 207 Vitest cases and 66 Playwright cases passed. The separate workspace suite and demo asset check passed. No production roots are bundled by default. Review the [operating steps](../operations/full-orbit-trust.md) before enabling issuance.

Working product and market fit benefit from opening a project without relaying trust files. The risk is dependence on service availability. Repeat the session-loss check and open the standalone verifier. Innovation and code quality benefit from independent, dated evidence with explicit withdrawal handling. The risk is stale history. Check the displayed cutoff and repeat the withdrawal test. A downloaded snapshot cannot reveal a later compromise. Approval times for individual v1 signatures cannot be reconstructed independently.

The independent reviewer and deployment operator still own protected signer provisioning, two-custodian approval, root delivery through a separate authenticated channel and hosted OIDC validation. The HTTPS signing adapter was not exercised with a live key service. Local results establish neither production custody nor staging readiness.
