# Standing grants acceptance

> Historical Testnet acceptance record for the December 2026 deployment. Use current profile IDs and rehearsal steps from the [deployment records](../release/deployments.md) and [Marketplace quickstart](../../specs/marketplace-platform/quickstart.md).

On December 17, 2026 the controlled [Stellar Testnet deployment](../release/deployments.md) completed [two fixture checkouts](../release/transactions.md) with identical mix audio. The campaign switch changes the matching file. The six-second recut reuses the first purchase.

A separate [catalog checkout](https://stellar.expert/explorer/testnet/tx/fd3877155069645bb3f1dff3a0dcdfc96cfef056d7829e136db50e5f29a946de) settled at ledger 6298095 for a fee of 161,010 stroops. The run used PostgreSQL 17, local objects and a pinned exnode collector. A new signed drums listing was selected in Chromium. RPC metadata confirmed credits of 2, 3 and 4 test XLM. The signed private WAV passed offline, then failed with a different campaign while settlement remained valid.

The live run used dedicated Testnet accounts through operator tooling. A person still needs to rehearse external extension prompts on the target device before release. The development run used no production database or R2 credentials. No hosted release or market study is represented here.

## Judge rehearsal

- For working product, use **pnpm demo** and check both payment reports. The live archive delay is separate from settlement.
- For innovation, switch campaign without changing the audio. Recheck the matching WAV and the six-second cut offline.
- For market fit, show how the report identifies a campaign mismatch even when the payment is valid.
- For code quality, run **pnpm test** and inspect the rollback, grant tampering, balance, archive and CLI/browser parity checks. The contract cannot read private terms, so the verifier checks their preimages and the client supplies intent independently.
