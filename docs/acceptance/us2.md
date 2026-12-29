# Atomic checkout acceptance

Use the [active Testnet deployment](../release/deployments.md). Check the [public transaction and payouts](../release/spring-trace.md) and the [private compliance path](zk-compliance.md) independently.

## Separate failure evidence

Run `pnpm plonk:ci` and `cargo test --locked --workspace`. Verify that a failed payout rolls back the whole order, a repeated order cannot settle twice and a changed grant is rejected. Run the [fleet test](../operations/fleet-upgrades.md) to exercise rollback across instances.

## Operator procedure

For a fresh connected purchase use a dedicated Testnet wallet and an isolated workspace. Record the checkout ID, network, source, approved amounts and intended destinations. Preserve the original hash before collecting a certificate. Reconcile the transfers and fee against the ledger. Use [recovery](gate-a-recovery.md) if the collector stops. Never substitute a new payment to recover an already settled order.

Run the [offline review](../guides/offline-rehearsal.md) with the downloaded evidence. Verify both a matching and a mismatched brief. A campaign failure must leave the payment result visible.
