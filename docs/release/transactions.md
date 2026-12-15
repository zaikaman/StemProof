# Controlled purchases

Both 15 December 2026 purchases use the same [testnet checkout](deployments.md), [payer and destinations](../../fixtures/receipts/a/order.json) and [team-controlled roster](../../fixtures/trust/policy.json). The team controls the payer, three payees and editor. Each order paid 20,000,000 stroops per part plus the fee shown. Both signed WAVs passed the local CLI with the corresponding independent brief on 15 December.

| Purchase | Ledger | Transaction hash | Fee in stroops |
|---|---:|---|---:|
| [A](../../fixtures/receipts/a/capture.json) | 6249523 | 3bd8c72bc139426afdf3022e9fdc4e052757731b4dd5798c9a3e01b10553d8b5 | 99,076 |
| [B](../../fixtures/receipts/b/capture.json) | 6249541 | de16bf294312d0cff7948343748c5de11302d1bf4635fe670f5aa26232a35f00 | 99,347 |

The [earlier pilot](../acceptance/us2.md#t193-evidence) is spent. Reserve a new random project ID, approved payer, independently enrolled roster and fee ceiling for the hosted demonstration. No authorized fresh order is reserved yet. Recheck the [budget](budget.md) before any expense. Never resubmit A or B.

## Full Orbit settlement on 15 December 2026

The [controlled pilot](../acceptance/live-pilot.md) used a fresh controlled roster and the same testnet contract (`CARJ4FWJ6TUOP5HY4JV2XTK3BXIMAEDOCCK4DKLAR5YIGFMBW3VBBXUJ`) as A and B. [Transaction deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76](https://stellar.expert/explorer/testnet/tx/deb7f5695f602d6343bc3e168f3ddc36389c677ef3bbd92e643158900f337c76) settled at ledger 6255763 on 2026-12-15 02:41:08 UTC (`1797302468`). Each new account received 2 test XLM. The fee was 106,686 stroops. The receipt passed independent local replay. No separate second Phase 7 live payment has been broadcast yet.
