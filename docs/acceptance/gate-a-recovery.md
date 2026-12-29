# Payment recovery acceptance

A paid order must survive a collector outage without a second payment. Use [the recovery rehearsal](../../apps/workspace-service/test/recovery.live.mjs) only with isolated PostgreSQL, temporary storage and disposable Testnet accounts. Keep production credentials out of the rehearsal.

1. Compare the catalog checkout and WASM to [the deployment record](../release/deployments.md). Confirm checkout is blocked before submission when collection is unavailable.
2. Interrupt collection after a successful payment. Record the original payer, order ID, network, transaction hash, ledger and expected payee deltas.
3. Restart the collector and request recovery of that order. Confirm the original transaction is used, each payee received exactly the expected amount and no second transfer occurred.
4. Verify that unauthorized requests cannot fetch originals. With the authorized delivery, compare native and offline browser verdicts and reject a changed file.

The [Full Orbit purchases](../release/transactions.md) demonstrate settled transfers. They are not evidence of a live process interruption. Keep any separate outage rehearsal results tied to the tested build.
