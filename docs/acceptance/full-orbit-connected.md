# Full Orbit · Connected approvals

15 December 2026 · Phase 6 · Windows, Chromium and disposable PostgreSQL 17 on one host

## Reproduce the local checks

From the repository root after the [toolchain setup](../../specs/verify-music-licenses/quickstart.md), start Docker and run these commands in PowerShell.

~~~powershell
pnpm typecheck
pnpm build
pwsh -NoProfile -File apps/workspace-service/test.ps1
pnpm exec playwright test people.spec.ts project.spec.ts full-orbit-musician.spec.ts full-orbit-trust.spec.ts full-orbit-offline.spec.ts
pnpm demo -Check -Port 5307
~~~

The final run passed typechecking, the production build, all five workspace checks and the demo check on port 5307. The full `pnpm test` run passed 77 Rust tests, 211 Vitest cases and 67 browser cases. The focused eight browser cases below are included in that total. Vite reported large chunk warnings for the hosted builds.

The [service test](../../apps/workspace-service/test/collaboration.test.ts) exercises the Hono routes and PostgreSQL. The [browser setup](../../apps/workspace-service/test/journey.test.ts) builds the real site with an ephemeral issuer root, creates isolated sessions and runs the [approval journey](../../tests/live/connected.ts). HTTP requests go to the in-process service. Temporary files hold ciphertext and the test captures mail in memory. No wallet submission or external message is required.

| Check | Observed outcome |
| --- | --- |
| Membership and invitation | Another address could not redeem the link. Replacement, expiry, cancellation and reuse returned 410. Decline succeeded. A changed account returned 412. Wrong part, wrong space, another reader and removed membership were denied. |
| Retry and integrity | The mail job remained unsent after a transport error. Two workers delivered one retry. A repeated upload returned the original result. A stale parent returned 409. Changed stored bytes failed integrity checking. Cleanup removed an abandoned object. |
| Brief and recording | The independent reviewer profile acted as the client for this test. Sharing required explicit confirmation. The producer had to compare and approve the incoming campaign before sending requests. A musician opened the limited preview, the producer revoked it and the reloaded inbox no longer offered it. Each signer supplied the original WAV separately. |
| Recovery | The harness dropped the first successful snapshot response. Retry left one revision 1. The producer accepted a signed quote, synced version 2 and closed the offline context. A new browser context recovered the recordings, project and one validated quote using the same transfer backup. |
| Negotiation and consent | The producer replaced the drums quote, collected the remaining quotes and froze terms. A further confirmed change cleared the first consent. Reopening the stale reply failed with zero current consents. Three fresh signatures enabled Review checkout. The test stopped there. |
| Portable exchange | Eight focused offline cases passed. The people test imported a client brief, discarded a conflicting copy without changing the original, compared the intended brief, matched the WAV and verified separate quote and final signatures. The connected test exchanged no request, response or policy JSON by hand. |

## Operator walkthrough

Use Team inbox to create a project and register separate transfer keys. Check each full encryption fingerprint independently. Invite musicians to individual parts and confirm their reviewed signing accounts or explicitly open a slot to the roster. For managed setup follow the [authority guide](../operations/full-orbit-trust.md). In the scoped workspace, prepare and save the project. Choose **Encrypt and sync saved project** only with permission to store the three recordings and private terms. Wait for the version confirmation before leaving. To resume, open the same managed setup, choose **New project**, then **Open latest version** with the original transfer backup. A conflict leaves the local draft intact unless the user confirms a backup and replacement. Recovering that backup creates a new order requiring new approvals.

Use **Share request** and **Share offer** separately. Musicians open the encrypted items in Team, match their originals, unlock for each signature and share the signed response. The producer reviews each decrypted reply in the project. Transfer expiry and signed quote deadlines are separate. A payment reference is a producer-supplied testnet hash. Independently check the delivered WAV and underlying transaction.

## Judging and limits

- Working product and market fit gain a repeatable handoff across isolated sessions. The extra transfer backup and fingerprint checks may slow first use. Measure that cost with real participants in Phase 9.
- Innovation retains separate client intent, musician signatures and independent offline review. The preview cannot establish a recording match. No new Stellar settlement is claimed.
- Code quality gains failure tests around access, retry and revision conflicts. Full encrypted snapshots trade storage and bandwidth for simpler recovery. Revocation stops future downloads. Downloaded copies remain available.

No external OIDC, SMTP, S3 or protected authority credentials were configured. Browser sessions replace physical devices in this rehearsal. The [hosted test](../../tests/live/connected.spec.ts) is opt-in. Only on an approved isolated installation, set STEMPROOF_CONNECTED_TRIAL to a protected local file matching the Trial type in the journey module and run `pnpm exec playwright test --config tests/live/connected.config.ts`. It requires test-only session states, separately registered transfer keys, valid invitations, an authenticated policy and a prepared encrypted round. Keep the private input and browser state outside source control. It can send notifications. Provider delivery, crash recovery across real storage, physical devices and live payment notification remain staging checks.
