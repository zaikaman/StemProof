# Quickstart & Rehearsal: StemProof Marketplace Platform

**Feature:** `specs/marketplace-platform`
**Date:** 2026-12-18

---

## 1. Prerequisites & Clean Build

```powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm bindings
pnpm typecheck
pnpm build
```

Verify outputs:
- `dist/stemproof.exe`
- `generated/stemproof_bg.wasm` and `generated/stemproof.js`
- `dist/product/offline/verifier.html` and `dist/product/offline/studio-offline.html`
- `scripts/check-dist.ps1`, `scripts/check-fixtures.ps1`, and `scripts/check-enrollment.ps1` all exit `0`.

---

## 2. Deterministic CI Suites

```powershell
pnpm test:cargo
pnpm test:signing
pnpm test:replay
pnpm test:service
pnpm test:browser
pnpm demo -Check -Port 5307
```

All suites must pass with zero skipped or flaky tests, and without live network keys in the environment.

---

## 3. Disposable Local PostgreSQL 17 Verification

Run with Docker Desktop and the pinned collector. The command creates its own PostgreSQL 17 cluster and temporary storage, with no production database configuration. A fresh run spends 6 Testnet XLM plus fees. See [resume instructions](../../apps/workspace-service/README.md#marketplace-rehearsal).

~~~powershell
$env:EXNODE_PATH = "$env:LOCALAPPDATA/StemProof/tools/bin/exnode.exe"
node apps/workspace-service/test/marketplace.live.mjs
~~~

## 4. End-to-End Judge & Product Rehearsal

1. Open Studio and choose **Testnet wallet**. Keep this browser profile for signing and recovery.
2. In **Publish**, choose a recording you control. Check the preview, levels, BPM and key estimates. Set price, end date and permissions. Sign and verify the recording appears in Marketplace and Dashboard.
3. In **Marketplace**, filter by channels, BPM, key and permissions. Audition a preview, open the artist profile and save a favorite. Choose **Add to Studio**, start a new project, then add another preview to that project. Confirm both channels are present.
4. In **Studio**, mix your own recording with paid recordings. Check that your recording costs 0 XLM. Select a clip and use **Find compatible** to change the recording. Check that the other channels retain their edits.
5. Check unauthenticated access to `/api/v3/stems/:id/original` is denied. Open **Review licenses**, verify payees, intended use and price, then confirm the recipient. Use **Back to mix** and reopen review. Check that the brief is preserved and confirmation resets. For a live Testnet rehearsal, confirm again, sign the payment once and follow **Prepare master**. Approve each original and sign the edition. If delivery stops, choose **Resume delivery** with the paying wallet. In **Licensed export**, check the musician payouts and verify the listening WAV with its matching private evidence offline.
6. **Musician Dashboard (`#dashboard`):** Switch to or inspect the paid musician's Dashboard, verify updated XLM earnings and Stellar Expert link, unlist a stem from future sales, and verify previously purchased WAVs still pass offline verification.
7. **Producer Workspace & Client Review (`#studio` -> `#review/<token>`):** Reload Studio to confirm automatic draft recovery, save two mix versions, share a Client Review Link, open it in a clean incognito browser context with zero wallet/account, post a timestamped comment, approve a version, download the authorized deliverable, and verify `Pass` offline in `dist/verifier.html`.

## 5. Project and delivery checks

Use a disposable browser profile for deletion checks. The historical files below replay existing Testnet purchases. They require no new transaction.

| Criterion | Rehearsal | Risk to check |
| --- | --- | --- |
| Working product | Name two Studio drafts. Reopen both from Projects. Save two named versions with different fades, compare them and restore one. | Restore must keep the version’s brief with its audio. Check Undo and reload. |
| Innovation | Set the intended use time at a recording’s exclusive end and confirm checkout is blocked. Move inside the shared window. In the offline verifier, load the policy, validators and brief A, then batch check both historical masters. Switch to brief B. | Only the eligible file should change. Both settlements must still pass. |
| Market fit | Approve a version different from the licensed delivery. Open Delivery readiness and check the locked downloads. Approve the matching version. In the batch list attach the corresponding evidence to a stripped WAV, open its full result and export JSON. | Verify the independent trust reminder remains visible. Keep filenames, reports and evidence private. |
| Code quality | Open Backups and recovery from Library. Save two projects sharing a recording, delete one and clean unused audio. Reopen the other. Edit the deleted project in an older tab. | Shared audio must remain readable. The stale draft must require a separate copy. An order backup cannot recover a lost session key. |

## 6. Account recovery rehearsal

Use a disposable profile and an operator-controlled external wallet. Keep a local backup before a conflict test. Account sync requires the hosted Studio and a private workspace service. The standalone verifier needs neither.

| Criterion | Rehearsal | Risk to check |
| --- | --- | --- |
| Working product | Create two guest Studio drafts. Connect the wallet and choose Copy to account. Wait for Saved to account. Connect the same wallet in a clean profile. Render the restored Studio draft offline. | Browser-local Testnet keys cannot follow you to a new profile. The service can decrypt synced work. |
| Innovation | Refresh producer feedback. Compare the approved listening draft with a different campaign or render. Check the two historical licensed WAVs offline against each independent brief. | A restored project or approval never substitutes for a verified purchase. |
| Market fit | Reopen a collection and a named version, then check the client, campaign and read status of a timed comment. Export independent delivery evidence. | Check the paying wallet before recovery. A guest copy can contain work from anyone sharing the profile. |
| Code quality | Run the workspace service core suite. Test another wallet, corrupt a disposable encrypted chunk, reconnect after an offline edit and submit a stale revision. | Preserve the prior workspace on failed restore. Resolve conflicts explicitly before replacing a copy. |

## Signed review and handoff

Follow the [controlled Testnet trace and judge rehearsal](../../docs/acceptance/review-decisions.md). Use `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm demo -Check -Port 5307` from the root. Run `./apps/workspace-service/test.ps1` with Docker for disposable PostgreSQL, object storage and the offline review round trip. Use the [operator guide](../../docs/operations/full-orbit-trust.md#decision-signing-and-rotation) for service key enrollment and report access.

## Score a local cut

Use [Score a commercial](../../README.md#score-a-commercial) and a short cut you control. Run `pnpm exec playwright test score.spec.ts` after the build for the network-blocked file rehearsal and the isolated catalog rehearsal. The catalog check stops at payout review.

| Criterion | Judge check | Risk to watch |
| --- | --- | --- |
| Working product | Drop the test MP4, mark the color change at two seconds, snap a clip and play across the cut. Review three musician payouts, then follow the controlled purchase rehearsal and verify the WAV offline. | Container support depends on the browser codec. Monitoring follows the audio clock and can drift during decoding. |
| Innovation | Keep the picture independent of the soundtrack evidence. Compare the two historical masters against separate briefs offline. | A matching cut or cue sheet cannot establish campaign clearance. |
| Market fit | Mark a product reveal, duck music under speech, then compare the cue sheet with the timeline. | Save the cue sheet before closing. Reference files can contain confidential client material. |
| Code quality | Run `pnpm exec vitest run score.test.ts` to check rendered levels, denied edits and delivery matching. | Layered fades consume clip and track capacity. A blocked dip must leave all tracks unchanged. |
