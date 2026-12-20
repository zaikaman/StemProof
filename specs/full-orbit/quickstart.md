# Full Orbit rehearsal

Use the [existing PowerShell setup and offline rehearsal](../verify-music-licenses/quickstart.md) and [workspace prerequisites](../../apps/workspace-service/README.md). These are implementation gates, not claims that the new paths already run.

From the repository root on main, inspect the active checklist. This checkout already selects Full Orbit. Git ignores `.specify`, so in a different Spec Kit installation set the feature directory for that PowerShell session using the first line.

~~~powershell
$env:SPECIFY_FEATURE_DIRECTORY = (Resolve-Path 'specs/full-orbit').Path
./.specify/scripts/powershell/check-prerequisites.ps1 -Json -RequireTasks -IncludeTasks
~~~

After installing the pinned toolchain and dependencies, run the checks below. Keep the demo separate from rebuilds.

~~~powershell
pnpm typecheck
pnpm build
pnpm exec playwright test people.spec.ts self-service.spec.ts onboarding.spec.ts project.spec.ts accessibility.spec.ts
pnpm test
pnpm bench
pwsh -NoProfile -File apps/workspace-service/test.ps1
pnpm demo -Check -Port 5307
pnpm demo
~~~

1. Start without an account. Compare A and B, switch campaigns and inspect the matching report. Authenticate the downloaded kit separately. Disconnect a second computer, repeat, change one sample and record findings.
2. For connected rehearsal use isolated test identities, private storage, the configured test services and authorized recipients. Exercise US2–US4 on distinct profiles and interrupt sync. Check a revoked invitation. No production messages.
3. Replay receipts without spending. Only with explicit approval and configured testnet wallet run `pnpm test:testnet` as described in the original quickstart. Reconcile uncertainty before any further attempt.
4. Deliver to an isolated client, test revocation and offline recut, then switch briefs and inspect the exported report. Record failures and blocked gates separately from passes.

Use [tasks](tasks.md) for evidence paths. All new feature and test paths there are planned unless already present. The [previous checklist](../verify-music-licenses/tasks.md) remains the historical record.

## Rehearse the invitation Inbox

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1 -Suite journey` after building. This uses disposable PostgreSQL, real service handlers and isolated Chromium sessions with pre-authenticated wallet sessions. The core suite verifies signed login challenges. Run `-Suite core` for expiry, replacement, replacement links and concurrent redemption. Run `-Suite journey-automatic` for the issuer and checkout review.

For a hosted rehearsal, create a project and invite drums and bass by wallet address. Create separate shareable links for keys and the client. Sign in with four different wallets in separate browser profiles. Check that Inbox shows only addressed invitations and filtering transfers preserves the badge. Review each link before accepting. Confirm both links become unusable after acceptance. Verify instrument names in signing setup, the client campaign form and all four grants in People.

Use a separate invitation to check decline feedback. Confirm that it disappears from both the badge and the list and that the original link no longer works. Record any routing errors separately from payment or signing failures.
