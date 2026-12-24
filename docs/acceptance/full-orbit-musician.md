# Phase 5 musician rehearsal

> Historical rehearsal record for 15 December 2026. The managed enrollment and invitation flows described here were superseded by the current wallet-bound flow. Use [wallet signing and recovery](../operations/signing.md) and the [Marketplace rehearsal](../../specs/marketplace-platform/quickstart.md) for current behavior.

December 15, 2026. Local Windows build, Chromium at 375 × 812 CSS pixels, disposable PostgreSQL 17 and isolated signing keys. This is a portable approval rehearsal. It neither submits a payment nor establishes a live wallet connection.

## What to verify

| Tasks | Reproduction | Result and tradeoff |
|---|---|---|
| T029, T035, T037, T039 | Run `pnpm exec playwright test full-orbit-musician.spec.ts people.spec.ts recut.spec.ts`. Open Invited, recover a key, export public details, match drums, sign a quote and reopen a final offer. | Wrong network, wrong WAV, mismatched signing account and a conflicting brief block progress. A different alias prompts a check. Both downloads verify with WASM. The second order uses the new quote and public fields from the other two fixture slots in a local unsigned order. It establishes one musician’s consent only. |
| T030, T033, T034, T038 | Run `pnpm exec vitest run keyfile.test.ts exchange.test.ts`. See [signing and recovery](../operations/signing.md). | A second concurrent signature fails. Mutation of reviewed inputs invalidates the result. Old signatures verify after replacement and the replacement key cannot sign for the original. One unlock per signature adds friction on phones. |
| T031, T032 | Run `pwsh -NoProfile -File apps/workspace-service/test.ps1` and `pnpm exec vitest run journal.test.ts`. | The local service verifies fixed callback construction, expiry, rotation, sign-out, scoped roles and removal. The browser restores only a local invitation fragment and retains profile progress after reload. A restored session leaves the signing key locked. A transfer requires its own private backup. Switching accounts separates local projects and journals. Anyone with control of the browser profile can inspect local storage, so use separate browser profiles on shared machines. |
| T036 | Run `pnpm exec vitest run wallet.test.ts` and the workspace suite. In a configured HTTPS project choose Team, Set up signing and payout, then Connect Varial. | The wallet adapter rejects a declined message, changed network and altered message. Disposable Stellar keys produce real SEP-53 signatures. The service verifies the message and the separate signing-key proof before recording pending ownership. Funding is unknown if the testnet RPC check fails. Manual address entry alone proves no ownership. |

Working product and market fit benefit from the phone handoff and explicit recovery steps. A width test cannot establish usability on a real device. Innovation and code quality benefit from independently checking the same recording against distinct signed commitments. Display names remain unsigned. Compare the campaign and recipient IDs with the independent brief. The v1 quote binds the order ID and private terms commitment. Final consent binds the entire ordered purchase. A changed order needs fresh consent.

## External checks

The deployment operator owns the verified-email provider and protected authority configuration. The musician owns the dedicated testnet account, physical device and wallet prompt. A live provider redirect, physical phone, wallet extension and RPC funding check remain unverified. No credentials, spending, deployment or invitation delivery were required for the local checks. The offline build excludes wallet, RPC and database modules.

## Validation record

The final local run passed `pnpm typecheck`, `pnpm build` (27 fixture files and 71 staged assets), `pnpm exec vitest run` (211 tests), `pnpm exec playwright test --workers=3` (67 tests), the disposable workspace suite and `pnpm demo -Check -Port 5307`. Earlier runs hit timing limits during the sample mutation, fixed arrangement and receipt worker checks. All three passed on repeat without increasing any timeout. Run the build, unit tests and browser suite in sequence to avoid contention for the native verifier.
