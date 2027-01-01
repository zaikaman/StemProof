# Payment recovery acceptance

A paid order must survive a collector outage without a second payment. Use [the recovery rehearsal](../../apps/workspace-service/test/recovery.live.mjs) only with isolated PostgreSQL, temporary storage and disposable Testnet accounts. Keep production credentials out of the rehearsal.

1. Compare the catalog checkout and WASM to [the deployment record](../release/deployments.md). Confirm checkout is blocked before submission when collection is unavailable.
2. Interrupt collection after a successful payment. Record the original payer, order ID, network, transaction hash, ledger and expected payee deltas.
3. Restart the collector and request recovery of that order. Confirm the original transaction is used, each payee received exactly the expected amount and no second transfer occurred.
4. Verify that unauthorized requests cannot fetch originals. With the authorized delivery, compare native and offline browser verdicts and reject a changed file.

The [Full Orbit purchases](../release/transactions.md) demonstrate settled transfers. They are not evidence of a live process interruption. Keep any separate outage rehearsal results tied to the tested build.

## Live rehearsal (`v1.2.6` working tree, 2027-01-01)

Ran `apps/workspace-service/test/recovery.live.mjs v126-cc4nm2e7` against `CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD` (`testnet-p30-20261231-plonk`) on `main` at `8e1d546` plus uncommitted local edits (disposable Docker `postgres:17-alpine`, temporary file storage, fresh Friendbot accounts; production `.env` untouched).

- **Order / tx / ledger / fee:** `c791792a3b4c3eddf55b776bf2ff56d6cbb309d595e61688911913989a211114` · [`b14696be0e87a0f630fcab4b96d1c3fe630dd0aec6b7206aa664a3bcd8ec6629`](https://stellar.expert/explorer/testnet/tx/b14696be0e87a0f630fcab4b96d1c3fe630dd0aec6b7206aa664a3bcd8ec6629) · ledger `6556707` · `90,255` stroops.
- **Payer:** `GCXG234F7KPSYUI5WTVWM5ICJN6TMRRZXQJASDPDFFRWKCNC54VKS7RP`.
- **Policy SHA-256 / master digest:** `c6781622022c6cb032806371395822141da2a9e15583c832d43d4a916c6c690b` · `26d2a50e93b230656051a74820ff1959ba4bf4e5e8d35a410b8c077dcde9db89`.
- **Exact payee deltas (6 test XLM total):** `GCIXBZBP…` `+1 XLM` (`10000000`), `GCTHQXVY…` `+2 XLM` (`20000000`), `GAHPJBJX…` `+3 XLM` (`30000000`).
- **Outage and recovery checks:** stopped collector returned `503` for readiness and registration with zero jobs; active collector registered `pending_rpc` before signing; after a single broadcast and simulated browser close before `POST /api/v2/orders`, the restarted collector transitioned `pending_rpc -> waiting_archive@6556707 -> assembling@6556707 -> waiting_archive@6556707 -> assembling@6556707 -> available@6556707` (`109,333`-byte bundle) while `license_orders` stayed empty. Recovery without proof returned `400`; repeated proof imports and `POST /api/v2/orders` returned the same tx and ledger with `1` order and `1` `payment.confirmed` outbox row (`9b59be51-d596-4dc1-9404-5ca6bff442b7`). Unauthenticated original downloads returned `403`, authorized buyer downloads returned `200` with matching source digests, and WASM, `dist/stemproof.exe` and offline Chromium (`dist/verifier.html`) all returned `Pass` at ledger `6556707` (omitting the sidecar did not pass).
- **Limits:** interruption used an aborted collector and a skipped catalog call while live RPC history was still available, and the run executed against a dirty `v1.2.6` working tree rather than a clean tagged checkout. Outbox persistence was checked locally; webhook delivery was not measured. Prior `T027` baseline run (`7086dafa…`, ledger `6440277`) remains historical.
