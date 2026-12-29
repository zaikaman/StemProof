# Stellar Testnet purchase rehearsal

The [release transaction list](../release/transactions.md) records deployment, key registration and four purchases under a single checkout. One operator controlled the accounts. These transactions demonstrate settlement and verification. They provide no evidence of customer adoption.

1. Verify the optimized WASM and pinned PLONK key using `pnpm verify:testnet --hosted`.
2. Follow the [Spring trace](../release/spring-trace.md). Separate the 9 XLM purchase from the network fee and compare all three destinations and amounts.
3. [Review both masters offline](../guides/offline-rehearsal.md). Change the campaign and confirm payment remains valid.
4. Check the [private proof](zk-compliance.md) with an independent commitment. An authenticated opening is sensitive.

For a new rehearsal use isolated storage and disposable Testnet wallets. Verify the expected contract before approval. Save the transaction hash before starting certificate collection. Follow [recovery](gate-a-recovery.md) if collection stops.
