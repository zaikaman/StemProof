# Quickstart & Rehearsal: StemProof 2026 Stellar Capabilities and Dual-Network Platform

**Date**: 2026-12-25
**Branch**: `main`

All tests use disposable local PostgreSQL / R2 harnesses and Testnet credentials only. Never run test scripts against the production database referenced in the root `.env`.

---

## 1. Clean-Checkout Baseline Gates
```powershell
cargo fetch --locked
pnpm install --frozen-lockfile
pnpm bindings
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm demo -Check -Port 5307
```

---

## 2. Gate A: Crash-Safe Payment Recovery Rehearsal (`US1`)
1. Run deterministic interruption harness covering both arrangement and 3-slot paths (browser close before `POST orders`, collector restart, expired RPC history, existing bundle with empty catalog, and stopped collector zero-send check):
   ```powershell
   pwsh -NoProfile -File scripts/test.ps1 -Suite service
   pwsh -NoProfile -File scripts/test.ps1 -Suite signing
   ```
2. Run controlled Testnet interruption rehearsal (requires dedicated controlled Testnet keys and disposable Postgres/R2):
   ```powershell
   pwsh -NoProfile -File scripts/test-testnet.ps1
   ```
   Confirm: one send, zero duplicate signatures, one sale row, one confirmation webhook event, unlocked originals, and exit-0 offline verification.

---

## 3. CAP-87 Hybrid PQ Resource & Parity Gate (`US3`)
```powershell
node scripts/checkout-costs.mjs
```
Inspect `dist/quality/checkout-costs.json` and verify `1, 2, 3, 4, 8, 16` license rows for both:
- **Registry-backed hybrid (`Ed25519 + ML-DSA-44`)**: 16 licenses `<= 65 KB` serialized tx, `<= 100M` test-host CPU insns, `<= 40 MiB` memory, `<= 200 KB` disk read.
- **Worst-case inline fallback (16 distinct unfunded musicians)**: 16 licenses `<= 90 KB` serialized tx (`tx_max_size_bytes = 132,096 B`), JSON manifest `<= 128 KiB`.

Run native CLI vs WASM vs SDK parity:
```powershell
pnpm test:replay
node scripts/check-sdk.mjs
```

---

## 4. Multi-Asset USDC & CAP-84 `W`-Address Rehearsal (`US4`)
- Verify native XLM fresh `G`-account creation succeeds (`price >= 2 * reserve`).
- Verify USDC payout to absent `G`-account fails closed in preflight.
- Verify USDC payout to CAP-84 `W`-address preserves `payeeMuxId` in settlement proof and offline report.

---

## 5. Passkey Smart Accounts & Agent `x402` Rehearsal (`US5` / `US6`)
- Run `contracts/smart-account` tests (`cargo test -p stemproof-smart-account`): confirm valid delegated spend succeeds; over-cap, expired, wrong-contract, revoked delegate, and cross-account replay revert atomically.
- Run Supervisor `x402` dry-run harness: valid challenge + exit-0 offline check approves asset; failed/unknown offline check quarantines; private offer or rights escalation stops with `409 HUMAN_APPROVAL_REQUIRED`.

---

## 6. Confidential Tokens & ZK Compliance Rehearsal (`US7` / `US8`)
- Verify public ledger events contain no plaintext negotiated payout amount in confidential mode.
- Check offline verdict with view key (`Pass / CONFIDENTIAL_MATCH`), without view key (`Unknown / VIEW_KEY_MISSING`), and wrong view key (`Fail / CONFIDENTIAL_MISMATCH`).
- Verify valid BN254 Groth16 / Poseidon compliance proof passes on-chain and offline; verify mutated floor, flipped flag, wrong brief commitment, and replayed order fail explicitly.

---

## 7. Governed Fleet Upgrade Rehearsal (`US9`)
```powershell
pwsh -NoProfile -File scripts/migrate-fleet.ps1 -DryRun
```
Assert dry-run snapshot reports 100% intact `Key::Order` markers and `Key::PqKey` entries, historical replay rejection holds, and pre-upgrade offline proofs still exit `0` under original dated policies.

---

## 8. Dual-Network Isolation & Gates B–F (`US2`)
- Exercise network-mixing, credential-swap, and collector-saturation negative suites on two disposable stacks (Testnet + Mainnet mock/dry-run).
- Verify Vercel packaging fails if any Testnet RPC, Friendbot URL, or secret enters a Mainnet build artifact.
- Complete rendered UI review at `320`, `390`, `768`, and `1440 px` in light and dark themes (screenshots in `.local/ui-review/`).
- Do not enable Mainnet writes until Gates B, C, D, E, and F are signed off with approved budget ceilings.
