# Quickstart and rehearsal for StemProof 2026 on Stellar Testnet

**Date**: 2026-12-29
**Branch**: `main`

Use disposable local PostgreSQL and R2 test storage. Never run tests against the production database in `.env`. Live rehearsals use dedicated, project-controlled Testnet accounts and test assets with no cash value. Stop on a wrong network, unknown deployment or missing prerequisites. The packaged demo requires no wallet.

For a quick check from a clean clone with the [README prerequisites](../../README.md#how-to-run), run `pnpm demo`. Use the [guided comparison](https://stemproof.vercel.app/#listen) for Testnet replay. [Verify the four purchases](../../docs/release/transactions.md) and [check private campaign proofs](../../docs/acceptance/zk-compliance.md). Follow the remaining sections for release verification.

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
pnpm plonk:ci
pnpm demo -BrowserCheck -NoOpen -Port 5307
pnpm verify:testnet --hosted
```

---

## 2. Gate A: Crash-Safe Payment Recovery Rehearsal (`US1`)
1. Run deterministic interruption harness covering both arrangement and 3-slot paths (browser close before `POST orders`, collector restart, expired RPC history, existing bundle with empty catalog, and stopped collector zero-send check):
   ```powershell
   pwsh -NoProfile -File scripts/test.ps1 -Suite service
   pwsh -NoProfile -File scripts/test.ps1 -Suite signing
   ```
2. For the controlled interruption scenario, use the [Gate A procedure](../../docs/acceptance/gate-a-recovery.md) with a fresh run name, dedicated Testnet keys and disposable storage. Confirm one send, one sale, one confirmation event, recovered originals and offline verification. Check the stopped collector separately for zero sends.
3. The three-slot marketplace rehearsal uses `scripts/test-testnet.ps1` with the [workspace prerequisites](../../apps/workspace-service/README.md). Keep its results separate from the arrangement recovery run.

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

## 6. Confidential Tokens & ZK Compliance Rehearsal (`US7` / `US8`, Testnet only)
- Verify public ledger events contain no plaintext negotiated payout amount in confidential mode.
- Check offline verdict with view key (`Pass / CONFIDENTIAL_MATCH`), without view key (`Unknown / VIEW_KEY_MISSING`), and wrong view key (`Fail / CONFIDENTIAL_MISMATCH`).
- Verify valid BN254 PLONK / Poseidon compliance proof passes on-chain and offline; verify mutated floor, flipped flag, wrong brief commitment, and replayed order fail explicitly.

---

## 7. Governed Fleet Upgrade Rehearsal (`US9`)
```powershell
pwsh -NoProfile -File scripts/migrate-fleet.ps1 -DryRun
```
Assert dry-run snapshot reports 100% intact `Key::Order` markers and `Key::PqKey` entries, historical replay rejection holds, and pre-upgrade offline proofs still exit `0` under original dated policies.

---

## 8. Testnet release rehearsal (US2)

1. **Check the target.** Confirm the app, wallet, RPC, collector and trust files agree on Testnet and the selected deployment. With disposable data, try a wrong network, unsupported epoch and foreign backup. Confirm no signatures, submissions, writes or original downloads occur.
2. **Trace a checkout.** Use the [controlled Testnet procedure](../../docs/acceptance/gate-a-recovery.md) with three musician payouts. Record the revision, contract ID, transaction hash, ledger, fee and three balance changes. Recover the same order after interruption. Verify the resulting WAV with its own independent brief and trust files. If a live run is unavailable, label the previous evidence as historical and leave the new run open.
3. **Replay the two historical purchases separately.** Disconnect the reviewer device. Follow the [Spring trace](../../docs/release/spring-trace.md) and compare both masters. Spring should accept A and Winter should accept B. Both payments must stay valid. Export the decision for the matching file without private inputs. Verify that removing required evidence prevents a pass.
4. **Review all eight capabilities.** Follow the [Testnet evidence table](tasks.md#testnet-evidence). Record which flows ran on the candidate, which use earlier contracts and which were local simulations. Keep the confidential payment and compliance checks in section 6. Do not perform a live upgrade for the rehearsal.
5. **Check the submission.** Follow [the release checklist](../../docs/release/checklist.md). Confirm the public source, README run steps, Testnet identifiers, evidence limits and offline files match the reviewed build.
