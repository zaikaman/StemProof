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

Never run destructive migrations or test harnesses against the production database in `.env`. Start a disposable loopback PostgreSQL 17 cluster with a dedicated schema/login and apply both `catalog-schema.sql` and `marketplace-schema.sql`:

```powershell
# Example against disposable local Postgres (port/password created locally for testing)
$env:WORKSPACE_DATABASE_URL = "postgres://play:$password@127.0.0.1:$port/postgres?sslmode=disable"
node apps/workspace-service/test/marketplace.live.mjs $port $password
```

---

## 4. End-to-End Judge & Product Rehearsal

1. **Instant Testnet Wallet (0 Extensions Needed):** Open `#marketplace` or `#studio`, select **Use 1-Click Testnet Wallet**, and verify Friendbot automatically funds the single browser-local Testnet G-address.
2. **Publish a Stem (`#publish`):** Upload a stereo 44.1 kHz `.flac` or `.wav` up to 120 seconds, confirm automatic 48 kHz mono conversion + peak/LUFS readout + pre-filled BPM/Key estimates, set price (`2 XLM`) and permissions, sign once, and verify it appears in `#marketplace` and `#dashboard`.
3. **Marketplace Discovery & Favorites (`#marketplace`):** Filter by instrument, BPM, key, and permission flag; audition inline; inspect the musician's profile; save a favorite; click **Add to Studio**.
4. **Compatibility & Self-Owned Mixing (`#studio`):** Mix your own published stem (`0 XLM` self-owned slot) with 2 external catalog stems (including the seeded gain-locked Bass stem). Adjust Bass gain to trigger a legal conflict, click **Swap** on the highest-scoring compatible Bass replacement, and verify the other two tracks' edits remain intact.
5. **Protected Originals & Live Atomic Checkout (`#studio`):** Confirm unauthenticated `/api/v2/stems/:id/original` returns `403`. Click **Pay External Musicians on Stellar Testnet**, verify live RPC settlement and musician balance deltas in ~5s, confirm Studio automatically fetches the lossless originals after settlement, wait for the background 64-ledger archive proof (or test historical demo WAV offline immediately), and export the signed WAV + `brief.json`.
6. **Musician Dashboard (`#dashboard`):** Switch to or inspect the paid musician's Dashboard, verify updated XLM earnings and Stellar Expert link, unlist a stem from future sales, and verify previously purchased WAVs still pass offline verification.
7. **Producer Workspace & Client Review (`#studio` -> `#review/<token>`):** Reload Studio to confirm automatic draft recovery, save two mix versions, share a Client Review Link, open it in a clean incognito browser context with zero wallet/account, post a timestamped comment, approve a version, download the authorized deliverable, and verify `Pass` offline in `dist/product/offline/verifier.html`.
