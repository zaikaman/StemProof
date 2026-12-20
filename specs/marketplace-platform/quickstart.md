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

Run with Docker Desktop and the pinned collector. The command creates its own PostgreSQL 17 cluster and temporary storage, with no production database configuration. A fresh run spends 7 Testnet XLM plus fees. See [resume instructions](../../apps/workspace-service/README.md#marketplace-rehearsal).

~~~powershell
$env:EXNODE_PATH = "$env:LOCALAPPDATA/StemProof/tools/bin/exnode.exe"
node apps/workspace-service/test/marketplace.live.mjs
~~~

## 4. End-to-End Judge & Product Rehearsal

1. **Instant Testnet Wallet (0 Extensions Needed):** Open `#marketplace` or `#studio`, select **Use 1-Click Testnet Wallet**, and verify Friendbot automatically funds the single browser-local Testnet G-address.
2. **Publish a Stem (`#publish`):** Upload a stereo 44.1 kHz `.flac` or `.wav` up to 120 seconds, confirm automatic 48 kHz mono conversion + peak/LUFS readout + pre-filled BPM/Key estimates, set price (`2 XLM`) and permissions, sign once, and verify it appears in `#marketplace` and `#dashboard`.
3. **Marketplace Discovery & Favorites (`#marketplace`):** Filter by instrument, BPM, key, and permission flag; audition inline; inspect the musician's profile; save a favorite; click **Add to Studio**.
4. **Compatibility & Self-Owned Mixing (`#studio`):** Mix your own published stem (`0 XLM` self-owned slot) with 2 external catalog stems (including the seeded gain-locked Bass stem). Adjust Bass gain to trigger a legal conflict, click **Swap** on the highest-scoring compatible Bass replacement, and verify the other two tracks' edits remain intact.
5. **Protected Originals & Live Atomic Checkout (`#studio`):** Confirm unauthenticated `/api/v2/stems/:id/original` returns `403`. Click **Pay External Musicians on Stellar Testnet**, verify live RPC settlement and musician balance deltas in ~5s, confirm Studio automatically fetches the lossless originals after settlement, wait for the background 64-ledger archive proof (or test historical demo WAV offline immediately), and export the signed WAV + `brief.json`.
6. **Musician Dashboard (`#dashboard`):** Switch to or inspect the paid musician's Dashboard, verify updated XLM earnings and Stellar Expert link, unlist a stem from future sales, and verify previously purchased WAVs still pass offline verification.
7. **Producer Workspace & Client Review (`#studio` -> `#review/<token>`):** Reload Studio to confirm automatic draft recovery, save two mix versions, share a Client Review Link, open it in a clean incognito browser context with zero wallet/account, post a timestamped comment, approve a version, download the authorized deliverable, and verify `Pass` offline in `dist/verifier.html`.

## 5. Project and delivery checks

Use a disposable browser profile for deletion checks. The historical files below replay existing Testnet purchases. They require no new transaction.

| Criterion | Rehearsal | Risk to check |
| --- | --- | --- |
| Working product | Name a Quick mix and a multitrack draft. Reopen both from Projects. Save two named multitrack versions with different fades, compare them and restore one. | Restore must keep the version’s brief with its audio. Check Undo and reload. |
| Innovation | Set a multitrack use time at a recording’s exclusive end and confirm checkout is blocked. Move inside the shared window. In the offline verifier, load the policy, validators and brief A, then batch check both historical masters. Switch to brief B. | Only the eligible file should change. Both settlements must still pass. |
| Market fit | Approve a version different from the licensed delivery. Open Delivery readiness and check the locked downloads. Approve the matching version. In the batch list attach the corresponding evidence to a stripped WAV, open its full result and export JSON. | Verify the independent trust reminder remains visible. Keep filenames, reports and evidence private. |
| Code quality | Open Backups and recovery from Library. Save two projects sharing a recording, delete one and clean unused audio. Reopen the other. Edit the deleted project in an older tab. | Shared audio must remain readable. The stale draft must require a separate copy. An order backup cannot recover a lost session key. |

## 6. Account recovery rehearsal

Use a disposable profile and an operator-controlled external wallet. Keep a local backup before a conflict test. Account sync requires the hosted Studio and a private workspace service. The standalone verifier needs neither.

| Criterion | Rehearsal | Risk to check |
| --- | --- | --- |
| Working product | Create a guest Quick mix and a multitrack draft. Connect the wallet and choose Copy to account. Wait for Saved to account. Connect the same wallet in a clean profile. Render the restored multitrack draft offline. | Browser-local Testnet keys cannot follow you to a new profile. The service can decrypt synced work. |
| Innovation | Refresh producer feedback. Compare the approved listening draft with a different campaign or render. Check the two historical licensed WAVs offline against each independent brief. | A restored project or approval never substitutes for a verified purchase. |
| Market fit | Reopen a collection and a named version, then check the client, campaign and read status of a timed comment. Export independent delivery evidence. | Check the paying wallet before recovery. A guest copy can contain work from anyone sharing the profile. |
| Code quality | Run the workspace service core suite. Test another wallet, corrupt a disposable encrypted chunk, reconnect after an offline edit and submit a stale revision. | Preserve the prior workspace on failed restore. Resolve conflicts explicitly before replacing a copy. |

## Signed review and handoff

Follow the [controlled Testnet trace and judge rehearsal](../../docs/acceptance/review-decisions.md). Use `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm demo -Check -Port 5307` from the root. Run `./apps/workspace-service/test.ps1` with Docker for disposable PostgreSQL, object storage and the offline review round trip. Use the [operator guide](../../docs/operations/full-orbit-trust.md#decision-signing-and-rotation) for service key enrollment and report access.
