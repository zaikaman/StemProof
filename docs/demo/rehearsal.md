# Testnet and offline rehearsal · 27 December 2026

## Phase 12 production replay

Open [the comparison](https://stemproof.vercel.app/#listen) or run `pnpm demo` from a fresh checkout. Compare both masters under Spring and Winter. The matching master changes while both settlements pass. For a separate check, open [Developers](https://stemproof.vercel.app/#developers) and run the [eight examples](../../sdk/README.md#version-4-test-vectors). Neither exercise needs a wallet.

See the [release audit](../release/checklist.md) for the deployed revision and the [transaction index](../release/transactions.md) for the two Phase 12 Testnet checkouts. The live rehearsals used disposable services. Replay the saved examples without creating another order.

## Phase 11 rehearsal

One operator used project-controlled Testnet wallets on local `main` at `17080491719ec9e713f1f1b25b6cf000f2f7e3f9` plus uncommitted Phase 11 changes. The [evidence index](../release/checklist.md) separates the live runs from earlier deployments. This was a functional rehearsal. No timed video or independent device review was recorded.

## Two live purchases on the unified Testnet contract

Both runs used `CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ` with isolated storage.

- **Interrupted checkout.** [Ledger 6469604](../acceptance/gate-a-recovery.md) paid three musicians 1, 2 and 3 test XLM in one transaction. After restart the buyer recovered all originals, rendered the master and verified the delivery against the separate brief. Repeating recovery produced one sale.
- **Studio checkout.** Chromium completed a separate [purchase at ledger 6469674](https://horizon-testnet.stellar.org/transactions/d31231a7a0e43bb7a67390d7ffda2bf714fda3d53f153189b56e0331b0e38181) at 11:47:10 UTC for a fee of 54,698 stroops. Studio displayed the verified ledger. The [browser run](../../apps/workspace-service/test/session.live.mjs) downloaded `master.wav`, `master.stpf`, `brief.json`, `policy.json` and `validators.toml` through the delivery controls. The CLI returned `pass` for that set. These downloads remain private.

## Offline campaign decision

The public comparison uses the 18 December Testnet purchases on `CC67EHHXILG4V6XGPYCPY5N7H7HS5O25KFCYNBSRZ3NW6QEAJR6IO6BQ`. Each paid 2, 3 and 4 test XLM. Follow the [Spring trace](../release/spring-trace.md) to check the signed grants, recipients and certified transfers.

Open the built `dist/verifier.html` offline. Load the original [policy](../../fixtures/trust/policy.json), [validators](../../fixtures/trust/validators.toml), both [masters](../../fixtures/masters) and [brief A](../../fixtures/briefs/a.json). Leave both files loaded and switch only to [brief B](../../fixtures/briefs/b.json). Chromium identified identical PCM and returned the following results.

| Master and ledger | Spring | Winter | Payment with either brief |
| --- | --- | --- | --- |
| [A · 6301558](https://horizon-testnet.stellar.org/transactions/dee93ffafadfe121cbd48f1b11c1cccb6b9ef4901757f789793d73fa986e2761) | Pass | Fail · wrong campaign | Pass |
| [B · 6301576](https://horizon-testnet.stellar.org/transactions/699aa323efd447f51ada8d731e6cf9755496382c66a6f7afca11b49d916b72ee) | Fail · wrong campaign | Pass | Pass |

Each failed file reported `CAMPAIGN_MISMATCH`. Replacing B with `stripped.wav` without a backup returned **Unknown**. For each matching master, **Production summary and offline checklist → Save JSON** exported the client summary with the edition, campaign, credits, checks and handoff checklist. Approval remained **Unknown**. The exports omitted agreement text and wallet credentials.

The guided replay and file review made no HTTP requests and raised no wallet prompts or funding requests. Chromium checks included keyboard access, receipt details, both themes and widths of 320, 390, 768 and 1440 pixels. The packaged `pnpm demo` smoke check separately verified the existing historical distribution. For recording checks use the [timed plan](storyboard.md).
