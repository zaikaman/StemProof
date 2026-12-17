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
4. Deliver to an isolated client, test revocation and offline recut, then run the paired review sessions. Record failures and blocked gates separately from passes.

Use [tasks](tasks.md) for evidence paths. All new feature and test paths there are planned unless already present. The [previous checklist](../verify-music-licenses/tasks.md) remains the historical record.

## Rehearse the invitation Inbox

Run `pwsh -NoProfile -File apps/workspace-service/test.ps1 -Suite journey` after building. This uses disposable PostgreSQL, real service handlers and isolated Chromium sessions with local verified identities. It skips Google and outbound mail. Run `-Suite core` for expiry, replacement, retry, legacy links and concurrent redemption. Run `-Suite journey-automatic` for the issuer and checkout review.

For a hosted rehearsal, have a producer create one project and four private invitations in People. Assign drums, bass, keys and client to separate authorized addresses. Leave the links unopened. In separate browser profiles, sign in with each invited Google account. Check that the Inbox badge survives opening Inbox and that switching a transfer filter leaves invitations visible. Accept each invitation. Verify the three instrument names in signing setup and the campaign form for the client. In the producer’s People view, check each project grant. No recipient should need to create a workspace, connect a wallet or sign anything to join.

Use a separate invitation to check decline feedback. Confirm that it disappears from both the badge and the list and that the original link no longer works. Record any routing errors separately from payment or signing failures.
