# Usability gate

## Full Orbit Phase 9, 15 December 2026

No independent participants were available. [SC-05 results](../research/results.md) remain unmeasured. These observations came from development checks in Chromium on Windows. They cannot establish adoption, time saved or unaided success.

### Original observations and automated retests

| Original observation | Impact | Change and retest |
| --- | --- | --- |
| Enter on Add recordings left the first WAV picker unfocused in both themes. | Keyboard users lost their place. | Focus now moves to Drums WAV. The keyboard test rejects an invalid mix, loads three originals, plays, pauses, seeks and checks a 12 second trim at 576000 frames. |
| Starting a project directly and opening Home hid the saved title behind the first tour. | A returning producer had to dismiss unrelated choices. | The direct entry test resumes the saved project. The people test opens the returned quote and producer progress without dismissing a tour. First visits and manual replay still have a single set of task choices. |
| A stale tab reported a conflict without a control to reopen saved work. A duplicate in Projects stayed on the same URL. | A stale write could not proceed and navigation was unclear. | At 320 CSS pixels the people test reopens the newer draft with Enter, clears a filter with no results and verifies both projects after duplication. Back to projects also returns from a duplicate on the same route. |
| Code review found conflict recovery kept the original campaign, payer and team while only replacing the order ID and clearing the round. | Old authorization details could be mistaken for a new decision. | Duplication and conflict recovery now share an explicit list of reusable fields. A title, three source references and an arrangement can carry over. The isolated journey restores the hosted two-consent version after backing up the three-consent draft, then recovers that backup as a separate draft with a fresh campaign and blank payer. |

### Reproduction and judging

Typechecking, the production build and the demo check passed. Vitest passed 222 tests across 33 files. Playwright passed 76 browser tests. The disposable workspace run passed all three configuration checks and five integration checks. It verified distinct order IDs for copied and recovered drafts, no inherited approvals or payer, a pending preview on Home, and account isolation after session loss. Vite warned about large production chunks.

Run from the repository root with the [rehearsal prerequisites](../../specs/full-orbit/quickstart.md). The workspace service check uses disposable PostgreSQL and an in-process service with isolated browser profiles. It needs Docker. No public deployment, real provider sign-in or fresh Stellar submission is implied.

~~~powershell
pnpm typecheck
pnpm build
pnpm demo -Check -Port 5307
pnpm exec vitest run
pwsh -NoProfile -File apps/workspace-service/test.ps1
$env:STEMPROOF_LAYOUT_CAPTURE = '1'
pnpm exec playwright test --workers=4
Remove-Item Env:STEMPROOF_LAYOUT_CAPTURE
~~~

For working product and code quality, inspect the project list before and after a signed quote expires. The next person changes as responses arrive. Check that recovering a conflict cannot count prior approvals. For market fit, compare the same tasks with the [paired protocol](../research/trial-plan.md) when participants are available. Saving an edition does not prove the client received it. Keep the historical A/B proof available offline and verify the opposite brief still changes the result.

The layout check captures Projects, Help and the standalone verifier with a real passing WAV at 320, 375, 390, 768, 1024, 1440 and 1920 CSS pixels in each theme. Inspect `target/phase9-*.png` after capture. The 640 by 400 viewport models 200% reflow on a 1280 by 800 desktop. The checks cover keyboard focus, reduced motion, status contrast and horizontal overflow. Physical phones and screen readers remain untested.

### Independent observations and retests

No original human observations or retests are recorded. Preserve each anonymous task, first-run wording, observed behavior, errors, assistance and outcome before making further corrections. Keep retest results separate and repeat the affected checks on the resulting build. Earlier automated quota and focus checks are in [adversarial testing](adversarial.md).
